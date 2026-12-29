import assert from "node:assert/strict";
import { compileFunction } from "node:vm";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const pass = (title) => process.stdout.write("PASS " + title + "\n");
const events = new Map(),
  commands = new Map();
let saved;
class Plugin {
  refs = [];
  loadData() {
    return saved;
  }
  saveData(data) {
    saved = structuredClone(data);
  }
  addCommand(command) {
    commands.set(command.id, command);
  }
  addSettingTab(tab) {
    this.tab = tab;
  }
  registerEvent(ref) {
    this.refs.push(ref);
  }
  registerDomEvent(owner, name, handler, options) {
    owner.addEventListener(name, handler, options);
    this.cleanup = () => owner.removeEventListener(name, handler, options);
  }
  unload() {
    this.cleanup();
    this.onunload();
    for (const ref of this.refs) events.delete(ref);
  }
}
class MarkdownView {
  mode = "source";
  getMode() {
    return this.mode;
  }
}
const notices = [];
const api = { Plugin, MarkdownView, PluginSettingTab: class {}, Notice: class { constructor(message) { notices.push(message); } } };
function load(code) {
  const mod = {};
  compileFunction(code, ["module", "require"])(mod, (id) => {
    assert.equal(id, "obsidian");
    return api;
  });
  return mod.exports;
}
async function unit(name) {
  const result = await build({
    entryPoints: ["src/" + name + ".ts"],
    write: false,
    format: "cjs",
    bundle: true,
    external: ["obsidian"],
  });
  return load(result.outputFiles[0].text);
}

const { format, active, embedRange } = await unit("format");
const red = "#c00000",
  blue = "#0070c0",
  yellow = "#FFF3A3A6",
  sky = "#ADCCFFA6";
const span = (s, c = red) => '<span style="color:' + c + '">' + s + "</span>";
const mark = (s, c = yellow) => '<mark style="background: ' + c + ';">' + s + "</mark>";
function edit(s, word, kind, c) {
  const start = typeof word === "number" ? word : s.indexOf(word);
  assert.ok(start >= 0);
  const result = format(s, start, start + (typeof word === "number" ? 0 : word.length), kind, c);
  if (result) assert.ok(result.from >= 0 && result.from <= result.to && result.to <= result.source.length);
  return result?.source;
}

assert.equal(edit("one two", "two", "text", "#C00000"), "one " + span("two"));
for (const value of ["#abc", "#FF3388", "#FF3388AA", "red", "rgb(2, 3, 4)", "rgba(0,0,0,.1)"]) {
  for (const s of [
    '<span style=" color : ' + value + ' ; ">hello</span>',
    '<font color="' + value + '">hello</font>',
    '<font style="color:' + value + '">hello</font>',
  ]) {
    assert.equal(edit(s, "hello", "text", blue), span("hello", blue));
    assert.equal(edit(s, 2, "text", null), "hello");
    assert.equal(active(s, 2, 2, "text"), value);
  }
}
const mixed = '<span title="a > b" style="color:red; font-weight: bold;">hello</span>';
assert.equal(edit(mixed, 4, "text", null), '<span title="a > b" style="font-weight: bold">hello</span>');
assert.equal(
  edit(mixed, 4, "text", blue),
  '<span title="a > b" style="font-weight: bold; color:#0070c0">hello</span>',
);
assert.equal(edit('<span style="background-color:red">a</span>', 3, "text", null), undefined);
pass("Legacy text colors and independent CSS");

for (const s of [
  mark("hello", "#FF5582A6"),
  "<mark>hello</mark>",
  '<mark style="background-color: rgba(0,0,0,.1)">hello</mark>',
]) {
  assert.equal(edit(s, 3, "highlight", sky.toLowerCase()), mark("hello", sky));
  assert.equal(edit(s, "hello", "highlight", null), "hello");
}
assert.equal(
  edit('<mark id="x" style="background:red; font-size:12px">hello</mark>', 2, "highlight", null),
  '<span id="x" style="font-size:12px">hello</span>',
);
const combined = mark(span("hello"));
assert.equal(edit(span("hello"), "hello", "highlight", yellow), combined);
assert.equal(edit(mark("hello"), "hello", "text", red), combined);
assert.equal(edit(combined, "hello", "text", null), mark("hello"));
assert.equal(edit(combined, "hello", "highlight", null), span("hello"));
assert.equal(edit(combined, "hello", "text", blue), mark(span("hello", blue)));
assert.equal(edit(combined, "hello", "highlight", sky), mark(span("hello"), sky));
for (const [kind, wrap, color] of [
  ["text", span, blue],
  ["highlight", mark, sky],
]) {
  const phrase = wrap("hello world test");
  assert.equal(edit(phrase, "world", kind, null), wrap("hello ") + "world" + wrap(" test"));
  assert.equal(edit(phrase, "world", kind, color), wrap("hello ") + wrap("world", color) + wrap(" test"));
  assert.equal(edit(phrase, phrase.indexOf("world") + 2, kind, color), wrap("hello world test", color));
}
assert.equal(edit(span("a b c"), "b", "highlight", yellow), span("a ") + mark(span("b")) + span(" c"));
pass("Highlight, nested layers and partial splits");

assert.equal(edit("x café-中文_42!", 5, "text", red), "x " + span("café-中文_42") + "!");
for (const [s, i] of [
  ["", 0],
  ["  ", 1],
  ["<mark>broken", 3],
  ["\x60x\x60", 1],
])
  assert.equal(edit(s, i, "text", red), undefined);
assert.equal(edit("a b", 1, "text", red), span("a") + " b");
assert.equal(edit("<mark>broken", 7, "text", red), "<mark>" + span("broken"));
const italic = '<span style="font-style:italic; font-style:italic; color:#00b050">hello</span>';
assert.equal(edit(italic, "hello", "text", null), '<span style="font-style:italic; font-style:italic">hello</span>');
assert.equal(edit(italic, "hello", "text", blue), italic.replace("#00b050", blue));
for (const raw of ['<font color="#000000">', '<font style="color:#000000">', '<span style="color:rgb(255, 0, 0)">', '<span style="color:#ff0000">']) {
  const input = raw + "hello" + (raw.startsWith("<font") ? "</font>" : "</span>");
  assert.equal(edit(input, input.length, "text", blue), span("hello", blue));
  assert.equal(edit(input, input.length, "text", null), "hello");
}
for (const [kind, wrap, c] of [["text", span, red], ["highlight", mark, yellow]]) {
  for (const junk of ["$<UVW>$", "<https://example.com>", "<b>", "<div>", '<div style="x">', "</iframe>",
    "$d_k<0$ and $d_k>0$", "<span>", "</span>", "<mark>", "</font>", "<font>", "<!-- " + combined + " -->", "`" + combined + "`"]) {
    const plain = junk + " word!";
    const styled = junk + " " + wrap("word") + "!";
    assert.equal(edit(plain, "word", kind, c), styled);
    assert.equal(edit(styled, "word", kind, null), plain);
    assert.equal(active(plain, 0, plain.length, kind), null);
  }
  for (const padding of ["", " ", "\t"]) {
    const s = combined + padding;
    assert.equal(active(s, s.length, s.length, kind), c);
    assert.equal(edit(s, s.length, kind, null), (kind === "text" ? mark("hello") : span("hello")) + padding);
  }
  const phrase = "  " + wrap("one") + " and " + wrap("two") + " ";
  assert.equal(active(phrase, 0, phrase.length, kind), c);
  assert.equal(edit(phrase, phrase, kind, null), "  one and two ");
  const replacement = kind === "text" ? blue : sky;
  assert.equal(edit(phrase, phrase, kind, replacement), "  " + ["one", " and ", "two"].map(x => wrap(x, replacement)).join("") + " ");
  assert.equal(edit("`foo`", "`foo`", kind, c), wrap("`foo`"));
  assert.equal(edit("`foo`", "foo", kind, c), undefined);
  assert.equal(edit(wrap("`foo`"), "`foo`", kind, null), "`foo`");
  assert.equal(edit("$$\nx\n$$\n$$\nword", "word", kind, c), "$$\nx\n$$\n$$\n" + wrap("word"));
  assert.equal(edit("$$\nword\n$$", "word", kind, c), undefined);
  for (const fence of ["$$", "~~~", "---"]) {
    const block = fence + "\n" + wrap("word") + "\n" + fence;
    assert.equal(edit(block, "word", kind, null), fence + "\nword\n" + fence);
  }
}
pass("Opaque tokens, legacy markup, adjacent layers, ranges, inline code and math");
const lines = "# title\n\n- [ ] task\n> quote\n~~~\ncode\n~~~\nend";
assert.equal(
  edit(lines, lines, "highlight", yellow),
  "# " +
    mark("title") +
    "\n\n- [ ] " +
    mark("task") +
    "\n> " +
    mark("quote") +
    "\n~~~\ncode\n~~~\n" +
    mark("end"),
);
pass("Word expansion, whitespace, malformed markup and multiline");

const { headingChanges, headingCounts, remapHeadingsChanges } = await unit("headings");
function headings(s, add, first = 0, last = s.split("\n").length - 1) {
  const rows = s.split("\n");
  for (const { from, to, text } of headingChanges(rows, first, last, add)) {
    const line = rows[from.line];
    rows[from.line] = line.slice(0, from.ch) + text + line.slice(to.ch);
  }
  return rows.join("\n");
}
assert.equal(headings("text\n## hello", false, 1, 1), "text\n# hello");
assert.equal(headings("# a\ntext\n###### b", true), "## a\ntext\n####### b");
assert.equal(headings("# a\ntext\n###### b", false), "a\ntext\n##### b");
assert.equal(headings("#### TY4et", false), "### TY4et");
assert.equal(headings("#### TY4et", true), "##### TY4et");
assert.equal(headings("# Title", false), "Title");
assert.equal(headings("Title", true), "# Title");
assert.equal(headings("a\nb", true), "# a\n# b");
assert.equal(headings("before\n###### full\n- item", true), "before\n####### full\n- item");
const blocks =
  "---\n# key\n---\n\x60\x60\x60python\n# comment\n\x60\x60\x60\n~~~js\n# example\n~~~\n$$\n# math\n$$\n$$x$$\n";
assert.equal(headings(blocks + "hello", true), blocks + "# hello");
assert.equal(headings(blocks, false, 4, 4), blocks);
const levels = Array.from({ length: 12 }, (_, i) => i + 1);
const ignored = blocks + "    # code\n\t## code\n#tag\n#######tag\n############# beyond\n";
assert.deepEqual(headingCounts((ignored + levels.map(n => "#".repeat(n) + "\tx").reverse().join("\n")).split("\n")),
  levels.map(level => ({ level, count: 1 })));
assert.equal(headings("########### x", true), "############ x");
assert.equal(headings("############ x", true), "############ x");
const sample = ignored + "##### A\n###### B\n  #######\t  C";
function mapped(entries) {
  const lines = sample.split("\n");
  for (const {from, to, text} of remapHeadingsChanges(lines, new Map(entries))) {
    const line = lines[from.line];
    lines[from.line] = line.slice(0, from.ch) + text + line.slice(to.ch);
  }
  return lines.join("\n");
}
assert.equal(mapped([[7,6]]), ignored + "##### A\n###### B\n  ######\t  C");
assert.equal(mapped([[5,6],[6,7]]), ignored + "###### A\n####### B\n  #######\t  C");
assert.equal(mapped([[1,2],[7,0]]), ignored + "##### A\n###### B\n  C");
assert.deepEqual(remapHeadingsChanges(sample.split("\n"), new Map([[7,7]])), []);
pass("Headings, end stops and protected blocks");

const { sanitize } = await unit("settings");
const defaults = sanitize(null);
assert.equal(defaults.allowHeadingOverflow, true);
assert.equal(sanitize({ allowHeadingOverflow: false }).allowHeadingOverflow, false);
assert.equal(defaults.showBar, false);
assert.equal(defaults.headingScope, "line");
assert.equal(sanitize({ headingScope: true }).headingScope, "line");
assert.equal(sanitize({ headingScope: "all" }).headingScope, "all");
assert.ok(defaults.menuText && defaults.menuHighlight && defaults.menuBar);
assert.deepEqual(
  defaults.favoriteColors,
  "#c00000 #ff0000 #eb5200 #ffff00 #92d050 #00b050 #0094f0 #0070c0 #023292 #7030a0".split(" "),
);
assert.deepEqual(
  defaults.paletteColors,
  "#c00000 #eb5200 #ffd500 #92d050 #00b050 #0094f0 #023292 #016a0d #7030a0 #7d6868".split(" "),
);
assert.deepEqual(
  defaults.highlights.map((s) => s.name + s.color),
  "Red#FFB7B7A6 Orange#FFB86CA6 Yellow#FFF3A3A6 Greenish-yellow#A9EB0EA6 Pale-Green#E3FFE4A6 Green#BBFABBA6 Cyan#ABF7F7A6 Blue#ADCCFFA6 Purple#D2B3FFA6 Pink#FFB8EBA6 Brown#999405A6 Grey#CACFD9A6".split(
    " ",
  ),
);
assert.deepEqual(
  sanitize({ showBar: "true", favoriteColors: [null], highlights: [{}], lastText: "red" }),
  defaults,
);
assert.deepEqual(sanitize({ highlights: [{ name: " A ", color: "#aabbcc" }] }).highlights, [
  { name: "A", color: "#AABBCCA6" },
]);
pass("Exact palettes and validated settings");

execFileSync(process.execPath, ["esbuild.config.mjs", "production"]);
execFileSync(process.execPath, ["--check", "main.js"]);
const code = readFileSync("main.js", "utf8");
assert.ok(Buffer.byteLength(code) < 60000);
assert.deepEqual(
  [...code.matchAll(/\brequire\(([^)]+)\)/g)].map((m) => m[1]).filter((id) => id !== '"obsidian"'),
  [],
);
const Bar = load(code).default;
pass("Production bundle " + Buffer.byteLength(code) + " bytes, Obsidian only");

const { window } = new JSDOM("<!doctype html><body></body>");
const doc = window.document;
globalThis.activeDocument = doc;
const proto = window.HTMLElement.prototype;
proto.createEl = function (tag) {
  const el = doc.createElement(tag);
  this.append(el);
  return el;
};
proto.createDiv = function () {
  return this.createEl("div");
};
proto.createSpan = function () {
  return this.createEl("span");
};
const editor = {
  source: "hello world",
  start: 0,
  end: 5,
  edits: 0,
  cm: { coordsAtPos: () => ({ left: 2048, top: 1000, bottom: 1024 }) },
  getValue() {
    return this.source;
  },
  getCursor(which) {
    return { line: 0, ch: which === "from" ? this.start : this.end };
  },
  posToOffset(p) {
    return p.ch;
  },
  offsetToPos(ch) {
    return { line: 0, ch };
  },
  replaceRange(text, from, to) {
    this.edits++;
    this.source = this.source.slice(0, from.ch) + text + this.source.slice(to.ch);
  },
  setSelection(a, b) {
    this.start = a.ch;
    this.end = b.ch;
  },
  transaction({ changes }) {
    for (const c of changes) this.replaceRange(c.text, c.from, c.to);
  },
  focus() {
    this.focused = true;
  },
};
const views = [editor, { ...editor }].map((e) => {
  const view = new MarkdownView();
  view.containerEl = doc.body.createDiv();
  view.containerEl.createDiv().className = "view-header";
  view.contentEl = view.containerEl.createDiv();
  view.contentEl.className = "view-content";
  view.editor = e;
  return view;
});
const plugin = new Bar();
plugin.app = {
  workspace: {
    on(name, cb) {
      events.set(name, cb);
      return name;
    },
    onLayoutReady(cb) {
      cb();
    },
    iterateAllLeaves(cb) {
      views.forEach((view) => cb({ view }));
    },
  },
};
const find = (selector) => doc.querySelector(selector);
const count = (selector) => doc.querySelectorAll(selector).length;
const bars = (n) => assert.equal(count(".mfb-bar"), n);
const popup = () => find(".mfb-picker");
function menu() {
  const items = {};
  events.get("editor-menu")(
    {
      addSeparator() {},
      addItem(cb) {
        cb({
          setTitle(title) {
            this.title = title;
            return this;
          },
          setIcon() {
            return this;
          },
          onClick(fn) {
            items[this.title] = fn;
          },
        });
      },
    },
    editor,
    views[0],
  );
  return items;
}
await plugin.onload();
bars(0);
assert.equal(commands.size, 12);
function settingToggle(name, value) {
  const definition = plugin.tab.getSettingDefinitions().find((row) => row.name === name);
  definition.render({
    addToggle(cb) {
      cb({
        setValue() {
          return this;
        },
        onChange(fn) {
          fn(value);
        },
      });
    },
  });
}
settingToggle("Show formatting bar", true);
bars(2);
settingToggle("Reverse heading buttons", true);
assert.equal(find('[data-add="true"]').title, "Promote heading (remove #)");
settingToggle("Reverse heading buttons", false);
settingToggle("Show formatting bar", false);
bars(0);
settingToggle("Text color", false);
assert.deepEqual(Object.keys(menu()), ["Highlight", "Remove highlight", "Show formatting bar"]);
settingToggle("Text color", true);
pass("Settings propagate live across views and context menus");
assert.deepEqual(Object.keys(menu()), ["Text color", "Remove text color", "Highlight", "Remove highlight", "Show formatting bar"]);
commands.get("toggle-format-bar").callback();
bars(2);
assert.equal(count(".view-header + .mfb-bar + .view-content"), 2);
views[1].mode = "preview";
events.get("layout-change")();
bars(1);
views[1].mode = "source";
events.get("layout-change")();
bars(2);
find(".mfb-bar > button").click();
bars(0);
menu()["Show formatting bar"]();
bars(2);
await plugin.pending;
assert.equal(saved.showBar, true);
assert.equal(
  find(".mfb-text").dispatchEvent(new window.MouseEvent("mousedown", { cancelable: true })),
  false,
);
pass("Bar visibility, persistence, pane modes and focus");

const tracked = new Set();
for (const owner of [doc, window]) {
  const add = owner.addEventListener.bind(owner),
    remove = owner.removeEventListener.bind(owner);
  const names = ["keydown", "pointerdown", "click", "resize"];
  owner.addEventListener = (name, fn, ...args) => {
    if (names.includes(name)) tracked.add(fn);
    add(name, fn, ...args);
  };
  owner.removeEventListener = (name, fn, ...args) => {
    tracked.delete(fn);
    remove(name, fn, ...args);
  };
}
function caret(pos) {
  assert.deepEqual([editor.start, editor.end], [pos, pos]);
}
function select(source, start, end = start) {
  Object.assign(editor, { source, start, end });
}
const actions = ["Text color", "Remove text color", "Highlight", "Remove highlight", "Hide formatting bar"];
for (const input of ["plain", " " + span("hello") + " ", span("hello")]) {
  select(input, input.endsWith(">") ? input.length : 0, input.length);
  assert.deepEqual(Object.keys(menu()), actions);
}
select("plain", 0, 5);
menu()["Remove text color"]();
menu()["Remove highlight"]();
assert.equal(editor.edits, 0);
assert.deepEqual(notices, []);
select("hello world", 0, 5);
menu()["Text color"]();
doc.body.dispatchEvent(new window.Event("click", { bubbles: true }));
assert.ok(popup());
assert.equal(count(".mfb-row button"), 20);
assert.ok(popup().contains(doc.activeElement));
doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight" }));
assert.equal(doc.activeElement.title, "#ff0000");
assert.ok(
  parseFloat(popup().style.left) < window.innerWidth && parseFloat(popup().style.top) < window.innerHeight,
);
editor.start = editor.end = 7;
find('[title="#0070c0"]').click();
assert.equal(editor.source, span("hello", blue) + " world");
assert.equal(editor.edits, 1);
caret(editor.source.indexOf("world"));
editor.start = editor.end = editor.source.indexOf("hello");
assert.equal(popup(), null);
menu().Highlight();
assert.equal(count(".mfb-row button"), 12);
find('[title="Yellow"]').click();
assert.equal(editor.source, mark(span("hello", blue)) + " world");
caret(editor.source.indexOf("world"));
assert.deepEqual(Object.keys(menu()), [
  "Text color",
  "Remove text color",
  "Highlight",
  "Remove highlight",
  "Hide formatting bar",
]);
menu()["Remove text color"]();
assert.equal(editor.source, mark("hello") + " world");
menu()["Remove highlight"]();
assert.equal(editor.source, "hello world");
caret(5);
commands.get("apply-last-text-color").editorCallback(editor);
assert.equal(editor.source, span("hello", blue) + " world");
find(".mfb-text").click();
assert.equal(find('[aria-pressed="true"]').title, blue);
doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
assert.equal(popup(), null);
commands.get("pick-highlight-color").editorCallback(editor, views[0]);
await Promise.resolve();
doc.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
assert.equal(popup(), null);
find(".mfb-highlight").click();
const custom = find('input[type="color"]');
custom.value = "#abcdef";
custom.dispatchEvent(new window.Event("change"));
assert.equal(editor.source, mark(span("hello", blue), "#ABCDEFA6") + " world");
caret(editor.source.indexOf("world"));
for (const [kind, wrap, color, command] of [
  ["Text color", span, blue, "apply-last-text-color"],
  ["Highlight", mark, "#ABCDEFA6", "apply-last-highlight-color"],
]) {
  for (const [tail, expected, distance] of [
    [" next", " next", 1], ["  next", "  next", 1], ["\tnext", "\tnext", 1],
    ["", " ", 1], ["\nnext", " \nnext", 1], [", next", ", next", 1], [".", ".", 1],
    [". next", ". next", 1], ["next", " next", 1],
  ]) {
    select("hello" + tail, 0, 5);
    commands.get(command).editorCallback(editor);
    const styled = wrap("hello", color);
    assert.equal(editor.source, styled + expected);
    caret(styled.length + distance);
    const before = editor.edits;
    select(editor.source, styled.indexOf("hello"), styled.indexOf("hello") + 5);
    commands.get(command).editorCallback(editor);
    caret(styled.length + distance);
    assert.equal(editor.edits, before);
    select(styled, styled.length);
    menu()["Remove " + kind.toLowerCase()]();
    assert.equal(editor.source, "hello");
    caret(5);
  }
}
select(combined, combined.indexOf("hello"), combined.indexOf("hello") + 2);
menu()["Text color"]();
find('[title="#c00000"]').click();
assert.equal(editor.source, combined + " ");
caret(editor.source.length);
select(combined, combined.indexOf("hello"));
menu()["Text color"]();
find('[title="#c00000"]').click();
assert.equal(editor.source, combined + " ");
caret(editor.source.length);
select("hello world", 0, 5);
find(".mfb-text").click();
find('[title="#0070c0"]').click();
caret(editor.source.indexOf("world"));
pass("Grouped menu, soft removal, nested, same-color, bar and last-color cursor placement");
const original = "---\nUpdated: old\n---\nhello world";
for (const selected of [true, false]) {
  select(original, original.indexOf("hello"), original.indexOf("hello") + (selected ? 5 : 0));
  menu()["Text color"]();
  editor.source = original.replace("old", "2026-12-29 14:35");
  const expected = editor.source.replace("hello", span("hello", blue));
  find('[title="#0070c0"]').click();
  assert.equal(editor.source, expected);
  caret(expected.indexOf("world"));
}
assert.deepEqual(notices, []);
select(original, original.indexOf("hello"), original.indexOf("hello") + 5);
menu().Highlight();
editor.source = original.replace("hello", "hullo");
find('[title="Pink"]').click();
assert.equal(editor.source, original.replace("hello", "hullo"));
assert.deepEqual(notices, ["Text changed. Select it again to format it."]);
pass("Timestamp rebase and conflict guard");
select("changed", 0);
assert.equal(editor.source, "changed");
find('[data-add="true"]').click();
assert.equal(editor.source, "# changed");
commands.get("promote-heading").editorCallback(editor);
assert.equal(editor.source, "changed");
pass("Menu, selection snapshot, picker, keyboard, pointer and commands");
const content = views[0].contentEl.createDiv();
content.className = "cm-content";
const embed = content.createSpan();
embed.className = "cm-html-embed";
embed.setAttribute("contenteditable", "false");
const after = doc.createTextNode(" analyst");
content.append(after);
const before = "First line\n- Bank of America   ";
const selection = doc.getSelection();
const colored = word => span(word, "#ff0000");
function render(html, word = "Summer", offset = 0) {
  select(before + html + after.data, 15);
  embed.replaceChildren(doc.importNode(JSDOM.fragment(html), true));
  editor.cm.contentDOM = content;
  editor.cm.posAtDOM = node => {
    if (node === embed) return before.length + offset;
    if (node === after) return before.length + html.length;
    throw new Error("Unknown node");
  };
  selection.removeAllRanges();
  const node = embed.querySelector("span, font")?.firstChild ?? embed.firstChild.firstChild;
  if (word) {
    const index = node.data.indexOf(word);
    selection.setBaseAndExtent(node, index, node, index + word.length);
  }
  return node;
}
function expectWidget(html) {
  assert.equal(editor.source, before + html + after.data);
  assert.ok(selection.isCollapsed);
}
const summer = colored("Summer");
const siblings = "<mark>" + summer + colored("Fall") + "</mark>";
const fall = siblings.indexOf("Fall");
assert.deepEqual(embedRange(siblings, 0, "SummerFall", 6, 10), { from: fall, to: fall + 4 });
assert.deepEqual(embedRange(summer + summer, summer.length, "Summer", 0, 6, summer.length),
  { from: summer.indexOf("Summer"), to: summer.indexOf("Summer") + 6 });
for (const offset of [-1, 0, 1, summer.length]) {
  render(summer, "Summer", offset);
  menu()["Remove text color"]();
  expectWidget("Summer");
  assert.equal(selection.rangeCount, 0);
}
render(summer);
find(".mfb-text").click();
find('[title="#0070c0"]').click();
expectWidget(span("Summer", blue));
render(summer);
menu().Highlight();
find('[title="Yellow"]').click();
expectWidget(mark(summer));
render(mark("Summer"));
commands.get("remove-highlight").editorCallback(editor, views[0]);
expectWidget("Summer");
render(mark("Summer"));
menu()["Text color"]();
find('[title="#0070c0"]').click();
expectWidget(mark(span("Summer", blue)));
const phrase = colored("hello world test");
render(phrase, "world");
menu()["Remove text color"]();
expectWidget(colored("hello ") + "world" + colored(" test"));
render(phrase, "world");
menu()["Text color"]();
find('[title="#0070c0"]').click();
expectWidget(colored("hello ") + span("world", blue) + colored(" test"));
const nested = "<mark>" + colored("hello world") + "</mark>";
render(nested, "world");
menu()["Remove text color"]();
expectWidget("<mark>" + colored("hello ") + "world</mark>");
render(nested, "world");
menu()["Remove highlight"]();
expectWidget("<mark>" + colored("hello ") + "</mark>" + colored("world"));
const node = render(summer);
selection.setBaseAndExtent(node, 0, after, 1);
editor.cm.posAtDOM = () => { throw new Error("No position"); };
editor.cm.posAtCoords = () => before.length;
menu()["Remove text color"]();
expectWidget("Summer");
const rightClick = () => embed.firstChild.dispatchEvent(new window.MouseEvent("contextmenu"));
render(summer, null);
rightClick();
menu()["Remove text color"]();
expectWidget("Summer");
render(summer, null);
menu()["Remove text color"]();
expectWidget(summer);
editor.end = 19;
rightClick();
menu()["Remove text color"]();
expectWidget(summer);
render(summer, null);
rightClick();
const now = Date.now;
try {
  Date.now = () => now() + 1000;
  menu()["Remove text color"]();
} finally {
  Date.now = now;
}
expectWidget(summer);
render(summer);
editor.source = colored("Other");
editor.start = editor.end = editor.source.indexOf("Other");
menu()["Remove text color"]();
assert.equal(editor.source, colored("Other"));
assert.match(notices.pop(), /expand the HTML/);
selection.removeAllRanges();
content.remove();
pass("Live Preview native ranges, nested and partial edits, right-click priority and cleanup");

let transactions = 0;
editor.transaction = ({ changes }) => {
  transactions++;
  const rows = editor.source.split("\n");
  for (const {from, to, text} of changes) {
    rows[from.line] = rows[from.line].slice(0, from.ch) + text + rows[from.line].slice(to.ch);
  }
  editor.source = rows.join("\n");
};
const body = blocks + "    # code\n\t## code\nbody\n- bullet\n> # quote\n";
const file = body + "# Title\nparagraph\n### Middle\n###### End";
const promoted = body + "# Title\nparagraph\n## Middle\n##### End";
const demoted = body + "## Title\nparagraph\n#### Middle\n####### End";
const promote = commands.get("promote-all-headings");
const demote = commands.get("demote-all-headings");
assert.equal(promote.name, "Promote all headings in file (remove #)");
assert.equal(demote.name, "Demote all headings in file (add #)");
for (const [command, expected] of [[promote, promoted], [demote, demoted]]) {
  select(file, 0);
  const prev = transactions;
  command.editorCallback(editor);
  assert.equal(editor.source, expected);
  assert.equal(transactions, prev + 1);
}
for (const [command, title, message] of [
  [promote, "", "No headings in this file."],
  [promote, "# One", "All headings are already at H1."],
  [demote, "############ Twelve", "All headings are already at H12."],
]) {
  select(body + title, 0);
  command.editorCallback(editor);
  assert.equal(notices.pop(), message);
  assert.equal(transactions, 2);
}
const scope = find(".mfb-scope");
const plus = find('[data-add="true"]'), minus = find('[data-add="false"]');
assert.equal(scope.textContent, "Line");
assert.equal(scope.getAttribute("aria-pressed"), "false");
scope.click();
await plugin.pending;
assert.equal(saved.headingScope, "all");
assert.equal(count('.mfb-scope[aria-pressed="true"]'), 2);
assert.equal(scope.textContent, "All");
assert.equal(plus.title, demote.name);
assert.equal(minus.getAttribute("aria-label"), promote.name);
select(file, 0);
minus.click();
assert.equal(editor.source, promoted);
select(file, 0);
plus.click();
assert.equal(editor.source, demoted);
assert.equal(transactions, 4);
settingToggle("Reverse heading buttons", true);
assert.equal(plus.title, promote.name);
select(file, 0);
plus.click();
assert.equal(editor.source, promoted);
settingToggle("Reverse heading buttons", false);
plugin.tab.getSettingDefinitions().find(row => row.name === "Default heading bar scope").render({
  addDropdown(cb) {
    cb({
      addOption() { return this; },
      setValue(value) { assert.equal(value, "all"); return this; },
      onChange(fn) { fn("line"); },
    });
  },
});
assert.equal(scope.textContent, "Line");
assert.equal(plus.title, "Demote heading (add #)");
select("#### TY4et\n## Other", 0);
plus.click();
assert.equal(editor.source, "##### TY4et\n## Other");
minus.click();
assert.equal(editor.source, "#### TY4et\n## Other");
pass("Whole-file commands, protected blocks, notices, single transactions and live scope");

const hierarchy = "#### A\n##### B\n###### C";
const shifted = "##### A\n###### B\n####### C";
select(hierarchy, 0);
demote.editorCallback(editor);
assert.equal(editor.source, shifted);
promote.editorCallback(editor);
assert.equal(editor.source, hierarchy);
settingToggle("Allow heading overflow past H6", false);
select("###### C\n####### D", 0);
demote.editorCallback(editor);
assert.equal(notices.pop(), "All headings are already at H6.");
plus.click();
assert.equal(editor.source, "###### C\n####### D");
promote.editorCallback(editor);
assert.equal(editor.source, "##### C\n###### D");
select("####### D", 0);
commands.get("promote-heading").editorCallback(editor);
assert.equal(editor.source, "###### D");
commands.get("demote-heading").editorCallback(editor);
assert.equal(editor.source, "###### D");
assert.equal(notices.pop(), "All headings are already at H6.");
pass("Overflow round trip, disabled demotion and recovery");

const openLevels = () => commands.get("remap-headings").editorCallback(editor, views[0]);
const control = text => [...popup().querySelectorAll("button")].find(b => b.textContent === text);
const keyDown = key => doc.activeElement.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
const levelsButton = find(".mfb-levels");
assert.equal(levelsButton.textContent, "H#");
select(ignored, 0);
openLevels();
assert.equal(notices.pop(), "No headings in this file.");
assert.equal(popup(), null);
select(hierarchy, 0);
levelsButton.click();
assert.equal(control("H7+ → H6"), undefined);
assert.equal(find('[aria-label="Increase target for H6"]').disabled, true);
keyDown("Escape");
assert.equal(popup(), null);
settingToggle("Allow heading overflow past H6", true);
select(shifted + "\n####### D\n############ E", 0);
openLevels();
assert.deepEqual([...popup().querySelectorAll(".mfb-level-row > span")].map(e => e.textContent),
  ["H5 (1)", "H6 (1)", "H7 (2)", "H12 (1)"]);
let expectedTransactions = transactions;
control("H7+ → H6").click();
assert.equal(transactions, ++expectedTransactions);
assert.equal(editor.source, "##### A\n###### B\n###### C\n###### D\n###### E");
assert.equal(popup(), null);

select("---\nupdated: 1\n---\n" + shifted, 0);
levelsButton.click();
assert.ok(control("Apply").disabled && control("Reset").disabled);
const firstTarget = find(".mfb-level-row select");
assert.equal(firstTarget.length, 9);
for (let n = 5; n < 12; n++) control("+").click();
assert.equal(firstTarget.value, "12");
assert.ok(control("+").disabled);
control("Reset").click();
control("−").click();
assert.equal(firstTarget.value, "4");
assert.equal(count(".mfb-changed"), 1);
control("Reset").click();
assert.equal(firstTarget.value, "5");
control("+").click();
find('[aria-label="Increase target for H6"]').click();
const seventh = find('[aria-label="Target for H7"]');
seventh.value = "0";
seventh.dispatchEvent(new window.Event("change"));
editor.source = editor.source.replace("updated: 1", "updated: 2\nother: true");
editor.focused = false;
control("Apply").click();
assert.equal(transactions, ++expectedTransactions);
assert.equal(editor.source, "---\nupdated: 2\nother: true\n---\n###### A\n####### B\nC");
assert.ok(editor.focused);
assert.equal(popup(), null);
openLevels();
control("−").click();
editor.source += "\n# inserted";
const changed = editor.source;
keyDown("Enter");
assert.equal(notices.pop(), "Headings changed. Open the panel again.");
assert.equal(editor.source, changed);
assert.equal(transactions, expectedTransactions);
assert.equal(popup(), null);
openLevels();
control("−").click();
keyDown("Enter");
assert.equal(transactions, ++expectedTransactions);
assert.ok(editor.source.endsWith("\ninserted"));
openLevels();
await Promise.resolve();
doc.body.click();
assert.equal(popup(), null);
assert.equal(tracked.size, 0);
openLevels();
events.get("file-open")();
assert.equal(popup(), null);
openLevels();
find(".mfb-text").click();
assert.equal(count(".mfb-heading-panel"), 0);
assert.ok(popup());
openLevels();
assert.equal(count(".mfb-picker"), 1);
assert.ok(find(".mfb-heading-panel"));
await Promise.resolve();
pass("Selective heading panel, live edits, dismissal and picker replacement");

assert.ok(tracked.size);
plugin.unload();
await Promise.resolve();
assert.equal(events.size, 0);
assert.equal(tracked.size, 0);
bars(0);
assert.equal(popup(), null);
pass("Unload removes bars, picker and listeners");

function organizerFixture() {
  const mounts = new Map();
  const organizer = {
    version: 1, enabled: true, visible: false, registrations: 0, removals: 0,
    isHosting(id) { return this.enabled && this.section?.id === id; },
    isVisible() { return this.visible; },
    registerSection(section) {
      this.registrations++;
      this.section = section;
      return () => {
        this.removals++;
        this.clear();
        this.section = undefined;
      };
    },
    clear() {
      for (const dispose of mounts.values()) dispose();
    },
    mount(view, ctx = { placement: "top", compact: false }) {
      const box = doc.body.createDiv();
      box.className = ctx.compact ? "bo-popover" : "bo-section";
      const cleanup = this.section.render(view, box, ctx);
      const row = box.querySelector(".mfb-controls.mfb-hosted");
      assert.ok(row);
      mounts.set(row, () => {
        box.remove();
        cleanup();
        mounts.delete(row);
      });
      return row;
    },
  };
  return organizer;
}

await plugin.pending;
saved = { showBar: true };
const host = organizerFixture();
const delegated = [];
const guest = new Bar();
guest.app = {
  workspace: plugin.app.workspace,
  plugins: { plugins: { "bar-organizer": { api: host } } },
  commands: { executeCommandById(id) {
    delegated.push(id);
    host.visible = !host.visible;
    return true;
  } },
};
await guest.onload();
bars(0);
events.get("bar-organizer:ready")(host);
assert.equal(host.registrations, 1);
const { render: renderSection, ...metadata } = host.section;
assert.equal(typeof renderSection, "function");
assert.deepEqual(metadata, {
  id: "markdown-format-bar", label: "Format", icon: "highlighter", order: 10, modes: ["source"],
});
menu()["Show formatting bar"]();
assert.ok(menu()["Hide formatting bar"]);
commands.get("toggle-format-bar").callback();
assert.deepEqual(delegated, Array(2).fill("bar-organizer:toggle-bar"));
assert.equal(guest.prefs.showBar, true);
bars(0);
pass("Already active Organizer registers once and owns visibility, menu and command");

host.visible = true;
const rows = views.map(view => host.mount(view));
assert.equal(rows[0].textContent, "AHH−H+LineH#");
assert.equal(count(".mfb-hosted > span"), 2);
Object.assign(guest.prefs, {
  lastText: "#112233", lastHighlight: "#66778899", headingScope: "all", reverseHeadings: true,
});
guest.save();
for (const row of rows) {
  assert.equal(row.style.getPropertyValue("--mfb-text"), "#112233");
  assert.equal(row.style.getPropertyValue("--mfb-highlight"), "#66778899");
  assert.equal(row.querySelector(".mfb-scope").textContent, "All");
  assert.equal(row.querySelector(".mfb-scope").getAttribute("aria-pressed"), "true");
  assert.equal(row.querySelector('[data-add="true"]').title, "Promote all headings in file (remove #)");
  assert.equal(row.querySelector('[data-add="false"]').title, "Demote all headings in file (add #)");
}
host.clear();
assert.equal(guest.hosted.size, 0);
guest.prefs.reverseHeadings = false;
guest.prefs.headingScope = "line";
guest.save();
assert.equal(rows[0].querySelector(".mfb-scope").textContent, "All");
pass("Live swatches, scope and reversed tooltips across split views with disposal");

for (const kind of ["text", "highlight", "levels"]) {
  select("# hello world", 2, 7);
  const order = [];
  const row = host.mount(views[0], {
    compact: true, placement: kind === "text" ? "status" : "header",
    closePopover() {
      order.push("close");
      assert.equal(popup(), null);
      host.clear();
      editor.start = editor.end = 0;
    },
  });
  if (kind === "text") {
    row.querySelector('[data-add="true"]').click();
    assert.equal(editor.source, "## hello world");
    row.querySelector('[data-add="false"]').click();
    assert.equal(editor.source, "# hello world");
    row.querySelector(".mfb-scope").click();
    assert.equal(row.querySelector(".mfb-scope").textContent, "All");
    assert.deepEqual(order, []);
  }
  const originalOffset = editor.posToOffset;
  editor.posToOffset = (pos) => {
    order.push("offset");
    return originalOffset(pos);
  };
  const btn = row.querySelector(".mfb-" + kind);
  btn.getBoundingClientRect = () => {
    order.push("rect");
    return new window.DOMRect(137, 75, 30, 28);
  };
  btn.click();
  editor.posToOffset = originalOffset;
  assert.deepEqual(order, kind === "levels" ? ["offset", "rect", "close"] : ["offset", "offset", "rect", "close"]);
  assert.equal(guest.hosted.size, 0);
  assert.equal(popup().style.left, "137px");
  assert.equal(popup().style.top, "109px");
  assert.equal(popup().classList.contains("mfb-heading-panel"), kind === "levels");
  events.get("file-open")();
}
pass("Compact taps keep heading adjustments open and transfer picker anchors before disposal");

host.enabled = false;
events.get("bar-organizer:change")(host);
bars(2);
host.enabled = true;
events.get("bar-organizer:change")(host);
bars(0);
events.get("bar-organizer:unload")(host);
bars(2);
guest.unload();
bars(0);
await guest.pending;
const late = new Bar();
late.app = plugin.app;
await late.onload();
bars(2);
const lateHost = organizerFixture();
events.get("bar-organizer:ready")(lateHost);
bars(0);
lateHost.mount(views[0]);
late.unload();
assert.equal(lateHost.removals, 1);
assert.equal(late.hosted.size, 0);
assert.equal(late.organizer, undefined);
assert.equal(count(".mfb-hosted"), 0);
assert.equal(events.size, 0);
assert.equal(tracked.size, 0);
bars(0);
pass("Section disable, re-enable, Organizer unload, late docking and guest unload");

saved = { showBar: false };
const loading = organizerFixture();
loading.enabled = false;
const early = new Bar();
early.app = {
  workspace: plugin.app.workspace,
  plugins: { plugins: { "bar-organizer": { api: loading } } },
};
await early.onload();
bars(0);
assert.ok(menu()["Show formatting bar"]);
loading.enabled = true;
loading.visible = true;
events.get("bar-organizer:ready")(loading);
assert.equal(loading.registrations, 1);
assert.ok(menu()["Hide formatting bar"]);
events.get("bar-organizer:unload")();
bars(0);
assert.ok(menu()["Show formatting bar"]);
early.unload();
assert.equal(events.size, 0);
pass("Pending Organizer activation preserves a hidden standalone preference");
window.close();
