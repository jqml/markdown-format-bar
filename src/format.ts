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
  let match: RegExpExecArray | null;
  let at = 0;
  function run(end: number) {
    if (end > at) runs.push({ start: at, end, path: stack.slice() });
  }
  while ((match = token.exec(line))) {
    run(match.index);
    at = token.lastIndex;
    const name = match[3]?.toLowerCase();
    if (
      !name ||
      /\/>$/.test(match[0]) ||
      /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name)
    ) {
      runs.push({ start: match.index, end: at, opaque: true, path: stack.slice() });
    } else if (match[2]) {
      const top = stack.pop();
      if (!top || top.name !== name) return null;
      top.end = at;
      top.close = match[0];
      if (top.start + top.open.length === match.index) {
        runs.push({ start: top.start, end: at, opaque: true, path: stack.slice() });
      }
    } else {
      if (stack.length >= 64) return null;
      const layer: Layer = { name, open: match[0], close: "", start: match.index, end: 0 };
      if (name === "mark") layer.kind = "highlight";
      if (name === "mark" || name === "span" || name === "font") {
        tag(name === "mark" ? "highlight" : "text", null, layer);
      }
      stack.push(layer);
      layers.push(layer);
    }
  }
  run(line.length);
  return stack.length ? null : { runs, layers };
}

function enclosing(layers: Layer[], from: number, to: number, kind: Kind) {
  return layers
    .slice()
    .reverse()
    .find((layer) => layer.kind === kind && layer.start <= from && layer.end >= to && from < layer.end);
}

export function active(source: string, from: number, to: number, kind: Kind): string | null {
  const start = from === 0 ? 0 : source.lastIndexOf("\n", from - 1) + 1;
  const end = source.indexOf("\n", from);
  const line = source.slice(start, end < 0 ? undefined : end);
  const parsed = parse(line);
  const layer = parsed && enclosing(parsed.layers, from - start, to - start, kind);
  return layer ? (layer.value ?? "") : null;
}

function inline(line: string, from: number, to: number, kind: Kind, color: string | null) {
  const parsed = parse(line);
  if (!parsed) return null;
  const { layers, runs } = parsed;
  if (from === to) {
    const current = enclosing(layers, from, to, kind);
    if (current) {
      from = current.start + current.open.length;
      to = current.end - current.close.length;
    } else {
      const run = runs.find((r) => r.start <= from && r.end >= from);
      if (!run || run.opaque) return null;
      const text = line.slice(run.start, run.end);
      const word = /[\p{L}\p{M}\p{N}_-]+/gu;
      let match: RegExpExecArray | null;
      while ((match = word.exec(text))) {
        if (
          run.start + match.index <= from &&
          (run.start + word.lastIndex > from || (from === run.end && word.lastIndex === text.length))
        ) {
          from = run.start + match.index;
          to = run.start + word.lastIndex;
          break;
        }
      }
      if (from === to) return null;
    }
  }
  const added = tag(kind, color);
  const replacements = new Map<Layer, Layer | null>();
  let path: Layer[] = [],
    source = "",
    first = -1,
    last = -1;
  function transition(next: Layer[]) {
    let common = 0;
    while (common < path.length && path[common] === next[common]) common++;
    for (let i = path.length - 1; i >= common; i--) source += path[i].close;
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
      (left !== run.start || right !== run.end || !run.path.some((layer) => layer.kind === kind));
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
  const skip = protectedLines(lines);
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
      !/^(?: {4}|\t)/.test(line) &&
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
