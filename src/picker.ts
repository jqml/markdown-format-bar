import type { Kind } from "./format";
import type { Settings } from "./settings";

export const labels = { text: "Text color", highlight: "Highlight" };
export const removeLabels = { text: "Remove text color", highlight: "Remove highlight" };

export function button(parent: HTMLElement, label: string, caption: string, action: () => void) {
  const el = parent.createEl("button");
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  el.textContent = caption;
  el.onmousedown = (event) => {
    event.preventDefault();
  };
  el.onclick = action;
  return el;
}

export function picker(
  doc: Document,
  point: { left: number; bottom: number; top: number },
  settings: Settings,
  kind: Kind,
  current: string | null,
  apply: (color: string | null) => void,
  dismiss: (focus: boolean) => void,
) {
  const win = doc.defaultView!;
  const panel = doc.body.createDiv();
  panel.className = "mfb-picker";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", labels[kind]);
  const text = kind === "text";
  const value = current ?? (text ? settings.lastText : settings.lastHighlight);
  const groups = text
    ? [settings.favoriteColors, settings.paletteColors].map((colors) =>
        colors.map((color) => ({ name: color, color })),
      )
    : [settings.highlights];
  const buttons: HTMLButtonElement[] = [];
  for (const group of groups) {
    if (!group.length) continue;
    const row = panel.createDiv();
    row.className = text ? "mfb-row" : "mfb-row mfb-highlights";
    for (const { name, color } of group) {
      const swatch = button(row, name, "", () => {
        apply(color);
      });
      swatch.style.setProperty("--mfb-color", color);
      swatch.setAttribute("aria-pressed", String(value.toLowerCase() === color.toLowerCase()));
      buttons.push(swatch);
    }
  }
  const footer = panel.createDiv();
  footer.className = "mfb-footer";
  const custom = footer.createEl("input");
  custom.type = "color";
  custom.setAttribute("aria-label", "Custom color");
  custom.title = value || "Custom color";
  // Use the browser's CSS color parser for legacy named, short hex and RGB values.
  const sample = footer.createSpan();
  sample.className = "mfb-sample";
  sample.style.color = value;
  sample.title = value || "Default highlight";
  const rgb =
    sample.style.color && win.getComputedStyle(sample).color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  custom.value = rgb
    ? "#" +
      rgb
        .slice(1)
        .map((channel) => Number(channel).toString(16).padStart(2, "0"))
        .join("")
    : "#000000";
  custom.onchange = () => {
    apply(text ? custom.value : custom.value.toUpperCase() + "A6");
  };
  button(footer, removeLabels[kind], removeLabels[kind], () => {
    apply(null);
  });

  const initial = buttons.find((b) => b.getAttribute("aria-pressed") === "true") ?? buttons[0] ?? custom;
  return mountPicker(panel, point, dismiss, initial, (event) => {
    if (event.key.startsWith("Arrow") && doc.activeElement !== custom && buttons.length) {
      event.preventDefault();
      const step = text ? 10 : 6;
      const delta =
        event.key === "ArrowRight"
          ? 1
          : event.key === "ArrowLeft"
            ? -1
            : event.key === "ArrowDown"
              ? step
              : -step;
      const idx = buttons.findIndex((b) => b === doc.activeElement);
      buttons[(((idx + delta) % buttons.length) + buttons.length) % buttons.length].focus();
    }
  });
}

export function mountPicker(
  panel: HTMLElement,
  point: { left: number; bottom: number; top: number },
  dismiss: (focus: boolean) => void,
  initial: HTMLElement,
  onKey: (event: KeyboardEvent) => void,
) {
  const doc = panel.ownerDocument;
  const win = doc.defaultView!;
  const viewport = win.visualViewport;
  function position() {
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? win.innerWidth;
    const height = viewport?.height ?? win.innerHeight;
    panel.style.setProperty("max-width", Math.max(0, width - 12) + "px");
    panel.style.setProperty("max-height", Math.max(0, height - 12) + "px");
    const rect = panel.getBoundingClientRect();
    const top =
      point.bottom + 6 + rect.height > y + height - 6 ? point.top - rect.height - 6 : point.bottom + 6;
    panel.style.setProperty("left", Math.max(x + 6, Math.min(point.left, x + width - rect.width - 6)) + "px");
    panel.style.setProperty("top", Math.max(y + 6, Math.min(top, y + height - rect.height - 6)) + "px");
  }
  function outside(event: Event) {
    if (!event.composedPath().includes(panel)) dismiss(false);
  }
  function key(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
    } else if (event.key === "Tab") {
      const items = panel.querySelectorAll<HTMLElement>("button:enabled, select:enabled, input:enabled");
      const first = items[0], last = items[items.length - 1];
      if (doc.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    } else onKey(event);
  }
  position();
  initial.focus({ preventScroll: true });
  doc.addEventListener("keydown", key, true);
  let disposed = false;
  win.queueMicrotask(() => {
    if (disposed) return;
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("click", outside, true);
  });
  win.addEventListener("resize", position);
  viewport?.addEventListener("resize", position);
  viewport?.addEventListener("scroll", position);
  return () => {
    disposed = true;
    panel.remove();
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("click", outside, true);
    win.removeEventListener("resize", position);
    viewport?.removeEventListener("resize", position);
    viewport?.removeEventListener("scroll", position);
  };
}
