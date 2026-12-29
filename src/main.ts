import { Editor, MarkdownView, Menu, Notice, Plugin } from "obsidian";
import { active, caretTarget, format, Kind } from "./format";
import { headingChanges } from "./headings";
import { FormatSettingsTab, sanitize } from "./settings";
import { button, labels, picker, removeLabels } from "./picker";

const noTarget = "Select text or place the cursor inside a word.";
const kinds: Kind[] = ["text", "highlight"];
function snapshot(editor: Editor) {
  return {
    editor,
    source: editor.getValue(),
    from: editor.posToOffset(editor.getCursor("from")),
    to: editor.posToOffset(editor.getCursor("to")),
  };
}
type Target = ReturnType<typeof snapshot>;

function heading(editor: Editor, add: boolean) {
  const start = editor.getCursor("from"),
    end = editor.getCursor("to");
  const last = end.ch === 0 && end.line > start.line ? end.line - 1 : end.line;
  const changes = headingChanges(editor.getValue().split("\n"), start.line, last, add);
  if (changes.length) editor.transaction({ changes });
  editor.focus();
}

function difference(source: string, next: string) {
  let start = 0,
    tail = 0;
  const limit = Math.min(source.length, next.length);
  while (start < limit && source[start] === next[start]) start++;
  while (tail < limit - start && source[source.length - tail - 1] === next[next.length - tail - 1]) tail++;
  return { start, tail };
}

// Rebase a pending picker over edits before or after its target.
function refresh(target: Target, kind: Kind): Target | null {
  const { editor, source, from, to } = target;
  const next = editor.getValue();
  if (next === source) return target;
  const range = from === to ? caretTarget(source, from, kind) : target;
  if (!range) return null;
  const { from: left, to: right } = range;
  const { start, tail } = difference(source, next);
  let shift = 0;
  if (start < right) {
    if (source.length - tail <= left) shift = next.length - source.length;
    else {
      // Independent changes on both sides can leave a unique target intact.
      const text = source.slice(left, right);
      const index = next.indexOf(text);
      if (!text || index < 0 || next.lastIndexOf(text) !== index || source.indexOf(text) !== left ||
          source.lastIndexOf(text) !== left) return null;
      shift = index - left;
    }
  }
  if (from === to) {
    const updated = caretTarget(next, from + shift, kind);
    if (!updated || updated.from !== left + shift || updated.to !== right + shift) return null;
  }
  return { editor, source: next, from: from + shift, to: to + shift };
}

function commit(target: Target, result: NonNullable<ReturnType<typeof format>>, applying: boolean) {
  const { editor, source } = target;
  let next = result.source;
  let cursor = result.to;
  if (applying) {
    const tags = /<\/(?:span|mark|font)\s*>/iy;
    tags.lastIndex = cursor;
    while (tags.test(next)) cursor = tags.lastIndex;
    const following = /[ \t\p{P}\p{S}]/uy;
    following.lastIndex = cursor;
    if (next[cursor] !== "<" && following.test(next)) cursor = following.lastIndex;
    else {
      next = next.slice(0, cursor) + " " + next.slice(cursor);
      cursor++;
    }
  }
  if (source !== next) {
    const { start, tail } = difference(source, next);
    editor.replaceRange(next.slice(start, next.length - tail),
      editor.offsetToPos(start), editor.offsetToPos(source.length - tail));
  }
  const pos = editor.offsetToPos(cursor);
  editor.setSelection(pos, pos);
}

export default class MarkdownFormatBar extends Plugin {
  private prefs = sanitize(null);
  private bars = new Map<MarkdownView, HTMLElement>();
  private closePicker?: () => void;
  private pending = Promise.resolve();
  private stopped = false;

  async onload() {
    this.stopped = false;
    this.prefs = sanitize(await this.loadData());
    this.addSettingTab(
      new FormatSettingsTab(this, this.prefs, () => {
        this.save();
      }),
    );
    this.addCommand({
      id: "toggle-format-bar",
      name: "Toggle formatting bar",
      callback: () => {
        this.toggle();
      },
    });
    for (const kind of kinds) {
      const text = kind === "text";
      this.addCommand({
        id: text ? "pick-text-color" : "pick-highlight-color",
        name: text ? "Apply text color" : "Apply highlight color",
        editorCallback: (editor, info) => {
          this.open(
            snapshot(editor),
            kind,
            info instanceof MarkdownView ? info.containerEl : activeDocument.body,
          );
        },
      });
      this.addCommand({
        id: text ? "apply-last-text-color" : "apply-last-highlight-color",
        name: text ? "Apply last-used text color" : "Apply last-used highlight color",
        editorCallback: (editor) => {
          this.apply(snapshot(editor), kind, this.last(kind));
        },
      });
      this.addCommand({
        id: text ? "remove-text-color" : "remove-highlight",
        name: removeLabels[kind],
        editorCallback: (editor) => {
          this.apply(snapshot(editor), kind, null);
        },
      });
    }
    this.addCommand({
      id: "promote-heading",
      name: "Promote heading (remove #)",
      editorCallback: (e) => {
        heading(e, false);
      },
    });
    this.addCommand({
      id: "demote-heading",
      name: "Demote heading (add #)",
      editorCallback: (e) => {
        heading(e, true);
      },
    });
    const ws = this.app.workspace;
    this.registerEvent(
      ws.on("editor-menu", (menu, editor, info) => {
        this.menu(menu, editor, info instanceof MarkdownView ? info.containerEl : activeDocument.body);
      }),
    );
    this.registerEvent(
      ws.on("layout-change", () => {
        this.sync();
      }),
    );
    this.registerEvent(
      ws.on("active-leaf-change", () => {
        this.sync();
      }),
    );
    this.registerEvent(
      ws.on("file-open", () => {
        this.closePicker?.();
        this.sync();
      }),
    );
    ws.onLayoutReady(() => {
      this.sync();
    });
  }

  onunload() {
    this.stopped = true;
    this.closePicker?.();
    this.sync();
  }

  private save() {
    this.sync();
    this.pending = this.pending
      .then(() => this.saveData(this.prefs))
      .catch(() => {
        new Notice("Could not save formatting settings.");
      });
  }

  private toggle() {
    this.prefs.showBar = !this.prefs.showBar;
    this.save();
  }

  private last(kind: Kind) {
    return kind === "text" ? this.prefs.lastText : this.prefs.lastHighlight;
  }

  private apply(target: Target, kind: Kind, color: string | null) {
    this.closePicker?.();
    if (this.stopped) return;
    const current = refresh(target, kind);
    if (!current) {
      new Notice("Text changed. Select it again to format it.");
      return;
    }
    const { editor, source, from, to } = current;
    editor.focus();
    const result = format(source, from, to, kind, color);
    if (!result) {
      if (color) new Notice(noTarget);
      return;
    }
    commit(current, result, color !== null);
    if (color && color !== this.last(kind)) {
      if (kind === "text") this.prefs.lastText = color;
      else this.prefs.lastHighlight = color;
      this.save();
    }
  }

  private open(target: Target, kind: Kind, host: HTMLElement, anchor?: HTMLElement) {
    this.closePicker?.();
    const { editor, source, from, to } = target;
    const doc = host.ownerDocument;
    // CM6 provides viewport coordinates even after a context menu takes focus.
    const cm = (editor as Editor & { cm?: { coordsAtPos(offset: number): DOMRect | null } }).cm;
    const point =
      anchor?.getBoundingClientRect() ??
      cm?.coordsAtPos?.(from) ??
      host.querySelector(".cm-cursor")?.getBoundingClientRect() ??
      host.getBoundingClientRect();
    const dispose = picker(
      doc,
      point,
      this.prefs,
      kind,
      active(source, from, to, kind),
      (color) => {
        this.apply(target, kind, color);
      },
      (focus) => {
        this.closePicker?.();
        if (focus) editor.focus();
      },
    );
    this.closePicker = () => {
      dispose();
      this.closePicker = undefined;
    };
  }

  private menu(menu: Menu, editor: Editor, host: HTMLElement) {
    const { menuText, menuHighlight, menuBar, showBar } = this.prefs;
    if (!menuText && !menuHighlight && !menuBar) return;
    const enabled = kinds.filter((k) => (k === "text" ? menuText : menuHighlight));
    const target = snapshot(editor);
    menu.addSeparator();
    for (const kind of enabled) {
      menu.addItem((item) =>
        item
          .setTitle(labels[kind])
          .setIcon(kind === "text" ? "baseline" : "highlighter")
          .onClick(() => {
            this.open(target, kind, host);
          }),
      );
      menu.addItem((item) =>
        item
          .setTitle(removeLabels[kind])
          .setIcon("eraser")
          .onClick(() => {
            this.apply(target, kind, null);
          }),
      );
    }
    if (menuBar)
      menu.addItem((item) =>
        item
          .setTitle(showBar ? "Hide formatting bar" : "Show formatting bar")
          .setIcon("panel-top")
          .onClick(() => {
            this.toggle();
          }),
      );
  }

  private sync() {
    const stale = new Set(this.bars.keys());
    if (this.prefs.showBar && !this.stopped)
      this.app.workspace.iterateAllLeaves((leaf) => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.getMode() !== "source") return;
        stale.delete(view);
        const bar = this.bars.get(view) ?? this.createBar(view);
        if (view.contentEl.previousElementSibling !== bar) view.contentEl.before(bar);
        bar.style.setProperty("--mfb-text", this.prefs.lastText);
        bar.style.setProperty("--mfb-highlight", this.prefs.lastHighlight);
        for (const control of Array.from(bar.querySelectorAll("button[data-add]"))) {
          const adds = (control.getAttribute("data-add") === "true") !== this.prefs.reverseHeadings;
          const label = adds ? "Demote heading (add #)" : "Promote heading (remove #)";
          control.setAttribute("title", label);
          control.setAttribute("aria-label", label);
        }
      });
    for (const view of stale) {
      this.bars.get(view)?.remove();
      this.bars.delete(view);
    }
  }

  private createBar(view: MarkdownView) {
    const bar = view.containerEl.createDiv();
    bar.className = "mfb-bar";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Formatting");
    const controls = bar.createDiv();
    controls.className = "mfb-controls";
    for (const kind of kinds) {
      const swatch = button(controls, labels[kind], kind === "text" ? "A" : "H", () => {
        this.open(snapshot(view.editor), kind, view.containerEl, swatch);
      });
      swatch.className = "mfb-" + kind;
    }
    controls.createSpan();
    for (const add of [false, true]) {
      const control = button(controls, "", add ? "H+" : "H−", () => {
        heading(view.editor, add !== this.prefs.reverseHeadings);
      });
      control.dataset.add = String(add);
    }
    button(bar, "Hide formatting bar", "×", () => {
      this.toggle();
      view.editor.focus();
    });
    this.bars.set(view, bar);
    return bar;
  }
}
