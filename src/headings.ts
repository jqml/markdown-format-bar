// Scan from the document start so selections beginning inside a block stay safe.
export function protectedLines(lines: string[]): boolean[] {
  let yaml = /^\uFEFF?---\s*$/.test(lines[0]);
  let fence = "";
  let math = false;
  let lastMarker = lines.length - 1;
  while (lastMarker >= 0 && !lines[lastMarker].includes("$$")) lastMarker--;
  return lines.map((line, index) => {
    if (yaml) {
      if (index && /^(---|\.\.\.)\s*$/.test(line)) yaml = false;
      return true;
    }
    if (!fence && !math && /^(?: {4}| {0,3}\t)/.test(line)) return true;
    const body = line.replace(/^(?:\s*>[ \t]?)*\s*/, "");
    if (fence) {
      const end = body.trimEnd();
      if (end.startsWith(fence) && (/^`+$/.test(end) || /^~+$/.test(end))) fence = "";
      return true;
    }
    if (!math) {
      const start = /^(?:(?:[-+*]|\d+[.)])\s+)?(`{3,}|~{3,})/.exec(body);
      if (start) {
        fence = start[1];
        return true;
      }
    }
    if (math || body.startsWith("$$")) {
      if (body.indexOf("$$", math ? 0 : 2) >= 0) math = false;
      else math = index < lastMarker;
      return true;
    }
    return false;
  });
}

function shift(lines: string[], first: number, last: number, add: boolean, all: boolean) {
  const skip = protectedLines(lines);
  const changes = [];
  let found = false;
  for (let line = first; line <= last; line++) {
    const value = lines[line];
    if (skip[line] || !value.trim()) continue;
    const ch = value.length - value.trimStart().length;
    const match = /^(#{1,6})(?:[ \t]+|$)/.exec(value.slice(ch));
    const level = match?.[1].length ?? 0;
    if (level && !found) {
      // Discard provisional plain-line additions even if the first heading is H6.
      changes.length = 0;
      found = true;
    }
    if (!level && (all || found || !add)) continue;
    if (add ? level === 6 : all && level === 1) continue;
    const remove = add ? 0 : level === 1 ? (match?.[0].length ?? 1) : 1;
    changes.push({
      from: { line, ch },
      to: { line, ch: ch + remove },
      text: add ? (level ? "#" : "# ") : "",
    });
  }
  const reason = changes.length ? null : !found ? "none" : add ? "max" : "min";
  return { changes, reason } as const;
}

export function headingChanges(lines: string[], first: number, last: number, add: boolean) {
  return shift(lines, first, last, add, false).changes;
}

export function allHeadingsChanges(lines: string[], add: boolean) {
  return shift(lines, 0, lines.length - 1, add, true);
}
