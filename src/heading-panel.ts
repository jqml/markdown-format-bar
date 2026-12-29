import { Notice, type Editor } from "obsidian";
import { headingCounts, remapHeadingsChanges } from "./headings";
import { button, mountPicker } from "./picker";

export function headingPanel(
  doc: Document, point: DOMRect, editor: Editor, allowOverflow: boolean, dismiss: (focus: boolean) => void,
) {
  const counts = headingCounts(editor.getValue().split("\n"));
  if (!counts.length) {
    new Notice("No headings in this file.");
    return;
  }
  const max = counts[counts.length - 1].level;
  const panel = doc.body.createDiv();
  panel.className = "mfb-picker mfb-heading-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Heading levels");
  const header = panel.createDiv();
  header.textContent = "Heading levels";
  if (max > 6) header.createSpan().textContent = "Overflow";

  function commit(mapping: Map<number, number>) {
    const lines = editor.getValue().split("\n");
    if (JSON.stringify(headingCounts(lines)) !== JSON.stringify(counts)) {
      new Notice("Headings changed. Open the panel again.");
    } else {
      const changes = remapHeadingsChanges(lines, mapping);
      if (changes.length) editor.transaction({ changes });
    }
    dismiss(true);
  }

  const draft = new Map<number, number>();
  const rows = counts.map(({ level, count }) => {
    const row = panel.createDiv();
    row.className = "mfb-level-row";
    const label = row.createSpan();
    label.textContent = "H" + level;
    if (level > 6) label.className = "mfb-overflow";
    label.createSpan().textContent = " (" + count + ")";
    const minus = button(row, "Decrease target for H" + level, "−", () => { update(select.selectedIndex - 1); });
    const select = row.createEl("select");
    select.setAttribute("aria-label", "Target for H" + level);
    const plus = button(row, "Increase target for H" + level, "+", () => { update(select.selectedIndex + 1); });
    const limit = allowOverflow ? 12 : Math.max(6, level);
    function update(target: number) {
      const end = Math.min(12, Math.max(7, max + 1, target));
      while (select.length <= end) {
        const n = select.length;
        const option = select.createEl("option");
        option.value = String(n);
        option.textContent = n ? "H" + n : "Plain";
      }
      select.selectedIndex = target;
      minus.disabled = target === 0;
      plus.disabled = target >= limit;
      row.classList.toggle("mfb-changed", target !== level);
      if (target === level) draft.delete(level);
      else draft.set(level, target);
      reset.disabled = apply.disabled = !draft.size;
    }
    select.onchange = () => { update(select.selectedIndex); };
    return { select, reset: () => { update(level); } };
  });

  const footer = panel.createDiv();
  footer.className = "mfb-footer";
  if (max > 6) {
    button(footer, "H7+ → H6", "H7+ → H6", () => {
      commit(new Map(counts.filter(c => c.level > 6).map(c => [c.level, 6])));
    });
  }
  function restore() {
    rows.forEach(row => { row.reset(); });
  }
  const reset = button(footer, "Reset", "Reset", restore);
  const apply = button(footer, "Apply", "Apply", () => { commit(draft); });
  apply.className = "mod-cta";
  restore();
  return mountPicker(panel, point, dismiss, rows[0].select, event => {
    if (event.key === "Enter" && panel.contains(doc.activeElement) && !apply.disabled) {
      event.preventDefault();
      event.stopPropagation();
      apply.click();
    }
  });
}
