import type { BarOrganizerApi, BarSectionContext } from "./organizer";
import { headingPanel } from "./heading-panel";
import { App, Editor, MarkdownView, Menu, Notice, Plugin } from "obsidian";
import { active, caretTarget, embedRange, format, Kind } from "./format";
import { allHeadingsChanges, shiftHeadings } from "./headings";
import { FormatSettingsTab, sanitize } from "./settings";
import { button, labels, picker, removeLabels } from "./picker";

const noTarget = "Select text or place the cursor inside a word.";
const kinds: Kind[] = ["text", "highlight"];
function widget(node: Node | null) {
  if (!node) return null;
  const isElement = (value: Node): value is Element => value.nodeType === 1;
  return (isElement(node) ? node : node.parentElement)?.closest(".cm-html-embed");
}

function snapshot(editor: Editor, host?: HTMLElement, clicked?: Element) {
  const source = editor.getValue();
  const from = editor.posToOffset(editor.getCursor("from"));
  const to = editor.posToOffset(editor.getCursor("to"));
  const target = { editor, source, from, to, host, unresolved: false };
  const cm = (editor as Editor & { cm?: {
    contentDOM?: HTMLElement;
    posAtDOM?(node: Node): number;
    posAtCoords?(point: { x: number; y: number }): number | null;
  } }).cm;
  if (!host || !cm) return target;
  const doc = host.ownerDocument;
  const sel = doc.getSelection();
  const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
  const root = cm.contentDOM ?? host;
  const selected = range && widget(range.startContainer);
  const embed = selected && root.contains(selected) ? selected : from === to ? clicked : null;
  if (!embed || !host.contains(embed) || !root.contains(embed)) return target;
  const text = (embed.textContent ?? "").replace(/^\n+|\n+$/g, "");
  let start = 0, end = text.length;
  if (range && embed === selected) {
    const prefix = doc.createRange();
    prefix.setStart(embed, 0);
    const length = (node: Node, offset: number) => {
      prefix.setEnd(node, offset);
      return prefix.toString().replace(/^\n+|\n+$/g, "").length;
    };
    start = length(range.startContainer, range.startOffset);
    if (embed.contains(range.endContainer)) end = length(range.endContainer, range.endOffset);
    else {
      // WebKit can include whitespace just beyond the widget on double-click.
      const tail = range.cloneRange();
      tail.setStartAfter(embed);
      if (tail.toString().trim()) return target;
    }
  }
  const position = (node: Node | null) => {
    try {
      return node ? cm.posAtDOM?.(node) : undefined;
    } catch {
      return undefined;
    }
  };
  const edge = position(embed.nextSibling);
  const resolve = (pos?: number | null) =>
    pos == null ? null : embedRange(source, pos, text, start, end, edge);
  let mapped = resolve(position(embed));
  if (!mapped && cm.posAtCoords) {
    const rect = embed.getBoundingClientRect();
    mapped = resolve(cm.posAtCoords({ x: rect.left, y: rect.top + rect.height / 2 }));
  }
  // An unsupported widget must never redirect an edit to a stale caret.
  return mapped ? { ...target, ...mapped } : { ...target, unresolved: true };
}
type Target = ReturnType<typeof snapshot>;

function headingLabel(add: boolean, all: boolean) {
  const scope = all ? "all headings in file" : "heading";
  return add ? `Demote ${scope} (add #)` : `Promote ${scope} (remove #)`;
}

function heading(editor: Editor, add: boolean, all: boolean, overflow: boolean) {
  const lines = editor.getValue().split("\n");
  const start = editor.getCursor("from"), end = editor.getCursor("to");
  const last = end.ch === 0 && end.line > start.line ? end.line - 1 : end.line;
  const { changes, reason } = all ? allHeadingsChanges(lines, add, overflow)
    : shiftHeadings(lines, start.line, last, add, false, overflow);
  if (changes.length) editor.transaction({ changes });
  else if (reason && (all || reason === "max")) new Notice(reason === "none" ? "No headings in this file."
    : `All headings are already at ${reason === "min" ? "H1" : overflow ? "H12" : "H6"}.`);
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
  return { ...target, source: next, from: from + shift, to: to + shift };
}

function commit(target: Target, result: NonNullable<ReturnType<typeof format>>, applying: boolean) {
  const { editor, source } = target;
  const sel = target.host?.ownerDocument.getSelection();
  const anchor = sel && widget(sel.anchorNode);
  if (anchor && target.host?.contains(anchor)) sel.removeAllRanges();
  let next = result.source;
  let cursor = result.to;
  if (applying) {
    const tags = /<\/(?:span|mark|font)\s*>/iy;
    tags.lastIndex = cursor;
    while (tags.test(next)) cursor = tags.lastIndex;
    const following = /[ \t\p{P}\p{S}]/uy;
    following.lastIndex = cursor;
    if (next[cursor] !== "<" && following.test(next)) cursor = following.lastIndex;
    // Splitting a layer can leave a styled suffix immediately after the edit.
    else if (!/^<(?:span|mark|font)\b/i.test(next.slice(cursor, cursor + 6))) {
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
  private organizer?: BarOrganizerApi;
  private unregister?: () => void;
  private hosted = new Set<HTMLElement>();
  private bars = new Map<MarkdownView, HTMLElement>();
  private closePicker?: () => void;
  private pending = Promise.resolve();
  private stopped = false;

  async onload() {
    this.stopped = false;
    const data: unknown = await this.loadData();
    if (this.stopped) return;
    this.prefs = sanitize(data);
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
            snapshot(editor, info instanceof MarkdownView ? info.containerEl : undefined),
            kind,
            info instanceof MarkdownView ? info.containerEl : activeDocument.body,
          );
        },
      });
      this.addCommand({
        id: text ? "apply-last-text-color" : "apply-last-highlight-color",
        name: text ? "Apply last-used text color" : "Apply last-used highlight color",
        editorCallback: (editor, info) => {
          this.apply(snapshot(editor, info instanceof MarkdownView ? info.containerEl : undefined), kind, this.last(kind));
        },
      });
      this.addCommand({
        id: text ? "remove-text-color" : "remove-highlight",
        name: removeLabels[kind],
        editorCallback: (editor, info) => {
          this.apply(snapshot(editor, info instanceof MarkdownView ? info.containerEl : undefined), kind, null);
        },
      });
    }
    this.addCommand({
      id: "remap-headings",
      name: "Remap heading levels…",
      editorCallback: (editor, info) => {
        this.openLevels(editor, info instanceof MarkdownView ? info.containerEl : activeDocument.body);
      },
    });
    this.addCommand({
      id: "promote-heading",
      name: "Promote heading (remove #)",
      editorCallback: (e) => {
        heading(e, false, false, this.prefs.allowHeadingOverflow);
      },
    });
    this.addCommand({
      id: "demote-heading",
      name: "Demote heading (add #)",
      editorCallback: (e) => {
        heading(e, true, false, this.prefs.allowHeadingOverflow);
      },
    });
    for (const add of [false, true]) {
      this.addCommand({
        id: add ? "demote-all-headings" : "promote-all-headings",
        name: headingLabel(add, true),
        editorCallback: (editor) => {
          heading(editor, add, true, this.prefs.allowHeadingOverflow);
        },
      });
    }
    let recent: { target: Element; time: number } | undefined;
    const doc = activeDocument;
    this.registerDomEvent(doc, "contextmenu", (event) => {
      const win = doc.defaultView;
      const target = win && event.target instanceof win.Node && widget(event.target);
      recent = target ? { target, time: Date.now() } : undefined;
    }, true);
    const ws = this.app.workspace;
    this.registerEvent(
      ws.on("editor-menu", (menu, editor, info) => {
        const clicked = recent && Date.now() - recent.time < 500 ? recent.target : undefined;
        recent = undefined;
        this.menu(menu, editor, info instanceof MarkdownView ? info.containerEl : undefined, clicked);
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
    this.registerEvent(ws.on("bar-organizer:ready", api => { this.attach(api); }));
    this.registerEvent(ws.on("bar-organizer:change", api => {
      if (api === this.organizer) this.sync();
    }));
    this.registerEvent(ws.on("bar-organizer:unload", api => {
      if (api && api !== this.organizer) return;
      this.detach();
      this.sync();
    }));
    const api = (this.app as App & {
      plugins?: { plugins?: Record<string, { api?: BarOrganizerApi }> };
    }).plugins?.plugins?.["bar-organizer"]?.api;
    if (api) this.attach(api);
    ws.onLayoutReady(() => {
      this.sync();
    });
  }

  private attach(api: BarOrganizerApi) {
    if (this.stopped || api.version !== 1) return;
    if (api !== this.organizer) {
      this.detach();
      this.organizer = api;
      this.unregister = api.registerSection({
        id: "markdown-format-bar",
        label: "Format",
        icon: "highlighter",
        order: 10,
        modes: ["source"],
        render: (view, container, ctx) => {
          const controls = this.createControls(view, container, ctx);
          this.hosted.add(controls);
          this.updateControls(controls);
          return () => { this.hosted.delete(controls); };
        },
      });
    }
    this.sync();
  }

  private detach() {
    this.unregister?.();
    this.unregister = undefined;
    this.organizer = undefined;
    this.hosted.clear();
  }

  private isHosted() {
    return Boolean(this.organizer?.isHosting("markdown-format-bar"));
  }

  onunload() {
    this.detach();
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
    if (this.isHosted()) {
      (this.app as App & {
        commands?: { executeCommandById?: (id: string) => boolean };
      }).commands?.executeCommandById?.("bar-organizer:toggle-bar");
      return;
    }
    this.prefs.showBar = !this.prefs.showBar;
    this.save();
  }

  private last(kind: Kind) {
    return kind === "text" ? this.prefs.lastText : this.prefs.lastHighlight;
  }

  private apply(target: Target, kind: Kind, color: string | null) {
    this.closePicker?.();
    if (this.stopped) return;
    if (target.unresolved) {
      new Notice("Click to expand the HTML, then select the text again.");
      return;
    }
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

  private anchorPoint(editor: Editor, host: HTMLElement, from: number, anchor?: DOMRect) {
    // CM6 provides viewport coordinates even after a context menu takes focus.
    const cm = (editor as Editor & { cm?: { coordsAtPos(offset: number): DOMRect | null } }).cm;
    return anchor ??
      cm?.coordsAtPos?.(from) ??
      host.querySelector(".cm-cursor")?.getBoundingClientRect() ??
      host.getBoundingClientRect();
  }

  private openLevels(editor: Editor, host: HTMLElement, anchor?: DOMRect, from = editor.posToOffset(editor.getCursor("from"))) {
    this.closePicker?.();
    const point = this.anchorPoint(editor, host, from, anchor);
    const dispose = headingPanel(host.ownerDocument, point, editor, this.prefs.allowHeadingOverflow, focus => {
      this.closePicker?.();
      if (focus) editor.focus();
    });
    if (dispose) this.closePicker = () => {
      dispose();
      this.closePicker = undefined;
    };
  }

  private open(target: Target, kind: Kind, host: HTMLElement, anchor?: DOMRect) {
    this.closePicker?.();
    const { editor, source, from, to } = target;
    const doc = host.ownerDocument;
    const point = this.anchorPoint(editor, host, from, anchor);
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

  private menu(menu: Menu, editor: Editor, host?: HTMLElement, clicked?: Element) {
    const { menuText, menuHighlight, menuBar, showBar } = this.prefs;
    if (!menuText && !menuHighlight && !menuBar) return;
    const enabled = kinds.filter((k) => (k === "text" ? menuText : menuHighlight));
    const target = snapshot(editor, host, clicked);
    menu.addSeparator();
    for (const kind of enabled) {
      menu.addItem((item) =>
        item
          .setTitle(labels[kind])
          .setIcon(kind === "text" ? "baseline" : "highlighter")
          .onClick(() => {
            this.open(target, kind, host ?? activeDocument.body);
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
          .setTitle((this.isHosted() ? this.organizer?.isVisible() : showBar) ? "Hide formatting bar" : "Show formatting bar")
          .setIcon("panel-top")
          .onClick(() => {
            this.toggle();
          }),
      );
  }

  private updateControls(bar: HTMLElement) {
    bar.style.setProperty("--mfb-text", this.prefs.lastText);
    bar.style.setProperty("--mfb-highlight", this.prefs.lastHighlight);
    const all = this.prefs.headingScope === "all";
    const scope = bar.querySelector(".mfb-scope")!;
    scope.textContent = all ? "All" : "Line";
    scope.setAttribute("aria-pressed", String(all));
    for (const control of Array.from(bar.querySelectorAll("button[data-add]"))) {
      const adds = (control.getAttribute("data-add") === "true") !== this.prefs.reverseHeadings;
      const label = headingLabel(adds, all);
      control.setAttribute("title", label);
      control.setAttribute("aria-label", label);
    }
  }

  private sync() {
    for (const controls of this.hosted) this.updateControls(controls);
    const stale = new Set(this.bars.keys());
    if (this.prefs.showBar && !this.stopped && !this.isHosted())
      this.app.workspace.iterateAllLeaves((leaf) => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.getMode() !== "source") return;
        stale.delete(view);
        const bar = this.bars.get(view) ?? this.createBar(view);
        if (view.contentEl.previousElementSibling !== bar) view.contentEl.before(bar);
        this.updateControls(bar);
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
    this.createControls(view, bar);
    button(bar, "Hide formatting bar", "×", () => {
      this.toggle();
      view.editor.focus();
    });
    this.bars.set(view, bar);
    return bar;
  }

  private createControls(view: MarkdownView, bar: HTMLElement, ctx?: BarSectionContext) {
    const anchor = (btn: HTMLElement) => {
      const rect = btn.getBoundingClientRect();
      if (ctx?.compact) ctx.closePopover?.();
      return rect;
    };
    const controls = bar.createDiv();
    controls.className = ctx ? "mfb-controls mfb-hosted" : "mfb-controls";
    for (const kind of kinds) {
      const swatch = button(controls, labels[kind], kind === "text" ? "A" : "H", () => {
        const target = snapshot(view.editor, view.containerEl);
        this.open(target, kind, view.containerEl, anchor(swatch));
      });
      swatch.className = "mfb-" + kind;
    }
    controls.createSpan();
    for (const add of [false, true]) {
      const control = button(controls, "", add ? "H+" : "H−", () => {
        heading(view.editor, add !== this.prefs.reverseHeadings, this.prefs.headingScope === "all", this.prefs.allowHeadingOverflow);
      });
      control.dataset.add = String(add);
    }
    button(controls, "Adjust all headings in file", "", () => {
      this.prefs.headingScope = this.prefs.headingScope === "all" ? "line" : "all";
      this.save();
    }).className = "mfb-scope";
    const levels = button(controls, "Remap heading levels", "H#", () => {
      const editor = view.editor;
      const from = editor.posToOffset(editor.getCursor("from"));
      this.openLevels(editor, view.containerEl, anchor(levels), from);
    });
    levels.className = "mfb-levels";
    levels.title = "Remap heading levels…";
    return controls;
  }
}
