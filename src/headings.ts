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

const heading = /^(#{1,12})(?:[ \t]+|$)/;

function visitHeadings(lines: string[], visit: (level: number, line: number, ch: number, width: number) => void) {
  const skip = protectedLines(lines);
  lines.forEach((value, line) => {
    if (skip[line]) return;
    const body = value.trimStart();
    const match = heading.exec(body);
    if (match) visit(match[1].length, line, value.length - body.length, match[0].length);
  });
}

export function headingCounts(lines: string[]) {
  const counts = Array<number>(13).fill(0);
  visitHeadings(lines, level => { counts[level]++; });
  return counts.flatMap((count, level) => count ? [{ level, count }] : []);
}

export function remapHeadingsChanges(lines: string[], mapping: ReadonlyMap<number, number>) {
  const changes: import("obsidian").EditorChange[] = [];
  visitHeadings(lines, (level, line, ch, width) => {
    const target = mapping.get(level);
    if (target === undefined || target === level || !Number.isInteger(target) || target < 0 || target > 12) return;
    changes.push({
      from: { line, ch },
      to: { line, ch: ch + (target ? level : width) },
      text: "#".repeat(target),
    });
  });
  return changes;
}

export function shiftHeadings(lines: string[], first: number, last: number, add: boolean, all: boolean, allowOverflow: boolean) {
  const skip = protectedLines(lines);
  const changes = [];
  let found = false;
  for (let line = first; line <= last; line++) {
    const value = lines[line];
    if (skip[line] || !value.trim()) continue;
    const ch = value.length - value.trimStart().length;
    const match = heading.exec(value.slice(ch));
    const level = match?.[1].length ?? 0;
    if (level && !found) {
      // Discard provisional plain-line additions even if the first heading is at the limit.
      changes.length = 0;
      found = true;
    }
    if (!level && (all || found || !add)) continue;
    if (add ? level >= (allowOverflow ? 12 : 6) : all && level === 1) continue;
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

export function headingChanges(lines: string[], first: number, last: number, add: boolean, allowOverflow = true) {
  return shiftHeadings(lines, first, last, add, false, allowOverflow).changes;
}

export function allHeadingsChanges(lines: string[], add: boolean, allowOverflow = true) {
  return shiftHeadings(lines, 0, lines.length - 1, add, true, allowOverflow);
}
