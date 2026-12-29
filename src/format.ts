import { protectedLines } from "./headings";

export type Kind = "text" | "highlight";
interface Layer {
  name: string;
  open: string;
  close: string;
  start: number;
  end: number;
  kind?: Kind;
  value?: string;
}
interface Run {
  start: number;
  end: number;
  path: Layer[];
  opaque?: boolean;
  code?: boolean;
}

// Split only at declaration boundaries, preserving quoted strings and URLs.
function declarations(css: string): string[] {
  const parts: string[] = [];
  let depth = 0,
    start = 0,
    quote = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\\") i++;
    else if (quote) {
      if (quote === c) quote = "";
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (!depth && c === ";") {
      parts.push(css.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(css.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function tag(kind: Kind, color: string | null, layer?: Layer): Layer | null {
  const highlight = kind === "highlight";
  let name = highlight && color ? "mark" : "span";
  let attrs = layer?.open.slice(1 + layer.name.length, -1) ?? "";
  const property = highlight ? /^background(?:-color)?\s*:/i : /^color\s*:/i;
  const declaration = color ? (highlight ? `background: ${color};` : `color:${color}`) : "";
  let hasStyle = false;
  // Match complete attributes so title="... color=..." cannot be mistaken for color.
  attrs = attrs.replace(
    /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
    (raw: string, key: string, double?: string, single?: string, bare?: string) => {
      const value = double ?? single ?? bare ?? "";
      if (key.toLowerCase() === "color" && layer?.name === "font") {
        layer.value ??= value.trim();
        return "";
      }
      if (key.toLowerCase() !== "style") return raw;
      const other = declarations(value).filter((part) => {
        if (!property.test(part)) return true;
        if (layer) layer.value = part.replace(property, "").trim();
        return false;
      });
      if (declaration) other.push(declaration);
      hasStyle = true;
      if (!other.length) return "";
      const quote = single !== undefined ? "'" : '"';
      return ` style=${quote}${other.join("; ")}${quote}`;
    },
  );
  if (layer && layer.value !== undefined) layer.kind = kind;
  if (!color && !attrs.trim()) return null;
  if (layer?.name === "font" && attrs.replace(/\s+style=(?:"[^"]*"|'[^']*')/i, "").trim()) name = "font";
  if (!hasStyle && declaration) attrs += ` style="${declaration}"`;
  return { name, open: `<${name}${attrs}>`, close: `</${name}>`, start: -1, end: -1, kind };
}

// Keep the original spelling and identity of each layer. Rebuilding from
// ancestor paths lets edits cross siblings without ever interleaving tags.
function parse(line: string) {
  const layers: Layer[] = [],
    stack: Layer[] = [],
    runs: Run[] = [];
  const token = /(`+)[^\n]*?\1(?!`)|<!--.*?-->|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  // Pair first so an orphan opener never becomes an ancestor of later runs.
  const tokens: RegExpExecArray[] = [];
  const paired = new Map<number, Layer>();
  let match: RegExpExecArray | null;
  while ((match = token.exec(line))) {
    tokens.push(match);
    const name = match[3]?.toLowerCase();
    if (!name || !/^(span|mark|font)$/.test(name) || /\/>$/.test(match[0])) continue;
    if (!match[2]) {
      stack.push({ name, open: match[0], close: "", start: match.index, end: 0 });
      continue;
    }
    let i = stack.length - 1;
    while (i >= 0 && stack[i].name !== name) i--;
    if (i < 0) continue;
    const layer = stack[i];
    stack.length = i;
    layer.end = token.lastIndex;
    layer.close = match[0];
    if (name === "mark") layer.kind = "highlight";
    tag(name === "mark" ? "highlight" : "text", null, layer);
    paired.set(layer.start, layer);
    paired.set(match.index, layer);
  }
  stack.length = 0;
  let at = 0;
  function run(end: number) {
    if (end > at) runs.push({ start: at, end, path: stack.slice() });
  }
  for (const part of tokens) {
    run(part.index);
    at = part.index + part[0].length;
    const layer = paired.get(part.index);
    if (!layer) {
      runs.push({ start: part.index, end: at, opaque: true, code: !!part[1], path: stack.slice() });
    } else if (part[2]) {
      stack.pop();
      if (layer.start + layer.open.length === part.index)
        runs.push({ start: layer.start, end: at, opaque: true, path: stack.slice() });
    } else {
      layers.push(layer);
      stack.push(layer);
    }
  }
  run(line.length);
  return { runs, layers };
}

// DOM Range and editor offsets both count UTF-16 units. At a boundary
// between runs, start in the next run but end in the previous one.
export function embedRange(source: string, pos: number, text: string, start: number, end: number, edge?: number) {
  if (!text || pos < 0 || pos > source.length || start >= end) return null;
  const base = source.lastIndexOf("\n", pos - 1) + 1;
  const newline = source.indexOf("\n", pos);
  const line = source.slice(base, newline < 0 ? undefined : newline);
  const { layers, runs } = parse(line);
  const at = pos - base;
  const rank = (layer: Layer) => edge === base + layer.end ? -1 : Math.abs(layer.start - at);
  const candidates = layers.filter(l => l.start <= at + 1 && l.end >= at - 1);
  for (const layer of candidates.sort((a, b) => rank(a) - rank(b))) {
    let visible = "", from = -1, to = -1;
    for (const run of runs) {
      if (run.opaque || !run.path.includes(layer)) continue;
      const offset = base + run.start - visible.length;
      visible += line.slice(run.start, run.end);
      if (from < 0 && start < visible.length) from = offset + start;
      if (to < 0 && end <= visible.length) to = offset + end;
    }
    if (visible === text && from >= 0 && to > from) return { from, to };
  }
  return null;
}

function adjacent(line: string, layers: Layer[], pos: number, kind?: Kind) {
  let end = pos;
  if (/[ \t]/.test(line.charAt(end - 1))) end--;
  while (end > 0) {
    const start = line.lastIndexOf("<", end - 1);
    if (start < 0 || !/^<\/(?:span|mark|font)\s*>$/i.test(line.slice(start, end))) break;
    const layer = layers.find((item) => item.end === end);
    if (layer && (!kind || layer.kind === kind)) return layer;
    end = start;
  }
}

function touched(line: string, layers: Layer[], from: number, to: number, kind: Kind) {
  return layers.slice().reverse().find((layer) =>
    layer.kind === kind && layer.start <= from && from < layer.end && layer.end >= to)
    ?? (from === to ? adjacent(line, layers, from, kind)
      : layers.find((layer) => layer.kind === kind && layer.start < to && layer.end > from));
}

export function active(source: string, from: number, to: number, kind: Kind): string | null {
  let start = from === 0 ? 0 : source.lastIndexOf("\n", from - 1) + 1;
  while (start <= to) {
    const end = source.indexOf("\n", start);
    const line = source.slice(start, end < 0 ? undefined : end);
    const layer = touched(line, parse(line).layers, from - start, to - start, kind);
    if (layer) return layer.value ?? "";
    if (end < 0) break;
    start = end + 1;
  }
  return null;
}

function caretRange(line: string, layers: Layer[], runs: Run[], pos: number, kind: Kind) {
  const current = touched(line, layers, pos, pos, kind) ?? adjacent(line, layers, pos);
  if (current) return { from: current.start + current.open.length, to: current.end - current.close.length };
  const run = runs.find((r) => !r.opaque && r.start <= pos && r.end >= pos);
  if (!run) return null;
  const text = line.slice(run.start, run.end);
  const word = /[\p{L}\p{M}\p{N}_-]+/gu;
  let match: RegExpExecArray | null;
  while ((match = word.exec(text))) {
    const from = run.start + match.index, to = run.start + word.lastIndex;
    if (from <= pos && pos <= to) return { from, to };
  }
  return null;
}

// Resolve the same implicit selection before and after a background edit.
export function caretTarget(source: string, pos: number, kind: Kind) {
  const start = pos ? source.lastIndexOf("\n", pos - 1) + 1 : 0;
  const end = source.indexOf("\n", pos);
  const line = source.slice(start, end < 0 ? undefined : end);
  const { layers, runs } = parse(line);
  const range = caretRange(line, layers, runs, pos - start, kind);
  return range && { from: start + range.from, to: start + range.to };
}

function inline(line: string, from: number, to: number, kind: Kind, color: string | null) {
  const { layers, runs } = parse(line);
  if (from === to) {
    const range = caretRange(line, layers, runs, from, kind);
    if (!range) return null;
    ({ from, to } = range);
  }
  const added = tag(kind, color);
  const replacements = new Map<Layer, Layer | null>();
  let path: Layer[] = [],
    source = "",
    first = -1,
    last = -1;
  let awaitingClose = false;
  function transition(next: Layer[]) {
    let common = 0;
    while (common < path.length && path[common] === next[common]) common++;
    for (let i = path.length - 1; i >= common; i--) source += path[i].close;
    // Even a partial same-color selection must leave the outer wrapper.
    if (awaitingClose && common === 0) {
      last = source.length;
      awaitingClose = false;
    }
    for (let i = common; i < next.length; i++) source += next[i].open;
    path = next;
  }
  for (const run of runs) {
    const left = Math.max(run.start, from),
      right = Math.min(run.end, to);
    const text = line.slice(run.start, run.end);
    // Never split an HTML atom or code span. A fully selected atom inside a
    // wrapper follows that wrapper when it is changed or removed.
    const keepAtom =
      run.opaque &&
      (left !== run.start || right !== run.end || (!run.code && !run.path.some((layer) => layer.kind === kind)));
    if (left >= right || keepAtom) {
      transition(run.path);
      source += text;
      continue;
    }
    if (left > run.start) {
      transition(run.path);
      source += line.slice(run.start, left);
    }
    const next: Layer[] = [];
    for (const layer of run.path) {
      if (layer.kind !== kind || (added && layer.open === added.open)) next.push(layer);
      else {
        if (!replacements.has(layer)) replacements.set(layer, tag(kind, color, layer));
        const changed = replacements.get(layer);
        if (changed) next.push(changed);
      }
    }
    if (added && !run.path.some((layer) => layer.kind === kind)) {
      const index = next.findIndex((layer) => layer.kind === "text");
      if (kind === "highlight" && index >= 0) next.splice(index, 0, added);
      else next.push(added);
    }
    transition(next);
    if (first < 0) first = source.length;
    source += line.slice(left, right);
    last = source.length;
    awaitingClose = !!color;
    if (right < run.end) {
      transition(run.path);
      source += line.slice(right, run.end);
    }
  }
  transition([]);
  return first < 0 || (!color && !replacements.size) ? null : { source, from: first, to: last };
}

export function format(source: string, from: number, to: number, kind: Kind, color: string | null) {
  if (color !== null) {
    if (!/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color)) return null;
    color =
      kind === "text"
        ? color.slice(0, 7).toLowerCase()
        : (color.length === 7 ? color + "A6" : color).toUpperCase();
  }
  const lines = source.split("\n");
  const skip = color ? protectedLines(lines) : [];
  let offset = 0,
    delta = 0,
    first = -1,
    last = -1;
  for (let i = 0; i < lines.length && offset <= to; i++) {
    const line = lines[i];
    const end = offset + line.length;
    if (
      !skip[i] &&
      end >= from &&
      line.trim() &&
      (!color || !/^(?: {4}|\t)/.test(line)) &&
      !/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+)$/.test(line)
    ) {
      // Leave block syntax and hard line breaks outside the inline HTML.
      const prefix =
        /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?(?:#{1,6}\s+)?/.exec(line)?.[0].length ?? 0;
      const start = Math.max(prefix, from - offset);
      const stop = Math.min(from === to ? line.length : line.trimEnd().length, to - offset);
      if (start < stop || (from === to && start === stop && start === from - offset)) {
        const edit = inline(line, start, stop, kind, color);
        if (edit) {
          lines[i] = edit.source;
          if (first < 0) first = offset + delta + edit.from;
          last = offset + delta + edit.to;
          delta += edit.source.length - line.length;
        }
      }
    }
    offset = end + 1;
  }
  return first < 0 ? null : { source: lines.join("\n"), from: first, to: last };
}
