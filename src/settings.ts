import { Notice, Plugin, PluginSettingTab, Setting } from "obsidian";

interface Swatch {
  name: string;
  color: string;
}

export interface Settings {
  showBar: boolean;
  headingScope: "line" | "all";
  allowHeadingOverflow: boolean;
  reverseHeadings: boolean;
  menuText: boolean;
  menuHighlight: boolean;
  menuBar: boolean;
  lastText: string;
  lastHighlight: string;
  favoriteColors: string[];
  paletteColors: string[];
  highlights: Swatch[];
}

const favorites = [
  "#c00000",
  "#ff0000",
  "#eb5200",
  "#ffff00",
  "#92d050",
  "#00b050",
  "#0094f0",
  "#0070c0",
  "#023292",
  "#7030a0",
];
const palette = [
  "#c00000",
  "#eb5200",
  "#ffd500",
  "#92d050",
  "#00b050",
  "#0094f0",
  "#023292",
  "#016a0d",
  "#7030a0",
  "#7d6868",
];
const highlights = [
  { name: "Red", color: "#FFB7B7A6" },
  { name: "Orange", color: "#FFB86CA6" },
  { name: "Yellow", color: "#FFF3A3A6" },
  { name: "Greenish-yellow", color: "#A9EB0EA6" },
  { name: "Pale-Green", color: "#E3FFE4A6" },
  { name: "Green", color: "#BBFABBA6" },
  { name: "Cyan", color: "#ABF7F7A6" },
  { name: "Blue", color: "#ADCCFFA6" },
  { name: "Purple", color: "#D2B3FFA6" },
  { name: "Pink", color: "#FFB8EBA6" },
  { name: "Brown", color: "#999405A6" },
  { name: "Grey", color: "#CACFD9A6" },
];

function hex(raw: unknown, alpha = false): string | undefined {
  if (typeof raw !== "string") return;
  const value = raw.trim();
  if (alpha && /^#[\da-f]{8}$/i.test(value)) return value.toUpperCase();
  if (/^#[\da-f]{6}$/i.test(value)) return alpha ? value.toUpperCase() + "A6" : value.toLowerCase();
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Keep an intentionally empty palette, but recover defaults for corrupted data.
function colors(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) {
    const valid = raw.map((value) => hex(value)).filter((color): color is string => !!color);
    if (!raw.length || valid.length) return valid;
  }
  return [...fallback];
}

function namedColors(raw: unknown): Swatch[] {
  if (Array.isArray(raw)) {
    const valid: Swatch[] = [];
    for (const item of raw) {
      if (!record(item) || typeof item.name !== "string") continue;
      const color = hex(item.color, true);
      const name = item.name.trim();
      if (color && name) valid.push({ name, color });
    }
    if (!raw.length || valid.length) return valid;
  }
  return highlights.map((item) => ({ ...item }));
}

export function sanitize(input: unknown): Settings {
  const data = record(input) ? input : {};
  return {
    showBar: data.showBar === true,
    headingScope: data.headingScope === "all" ? "all" : "line",
    allowHeadingOverflow: data.allowHeadingOverflow !== false,
    reverseHeadings: data.reverseHeadings === true,
    menuText: data.menuText !== false,
    menuHighlight: data.menuHighlight !== false,
    menuBar: data.menuBar !== false,
    lastText: hex(data.lastText) ?? favorites[0],
    lastHighlight: hex(data.lastHighlight, true) ?? highlights[2].color,
    favoriteColors: colors(data.favoriteColors, favorites),
    paletteColors: colors(data.paletteColors, palette),
    highlights: namedColors(data.highlights),
  };
}

type PaletteKey = "favoriteColors" | "paletteColors" | "highlights";
interface Row {
  name: string;
  desc?: string;
  render: (setting: Setting) => void;
}

export class FormatSettingsTab extends PluginSettingTab {
  constructor(
    plugin: Plugin,
    private settings: Settings,
    private save: () => void,
  ) {
    super(plugin.app, plugin);
  }

  // Hosts before 1.13 build the same controls through display().
  display() {
    this.containerEl.empty();
    for (const row of this.getSettingDefinitions()) {
      const setting = new Setting(this.containerEl).setName(row.name);
      if (row.desc) setting.setDesc(row.desc);
      row.render(setting);
    }
  }

  getSettingDefinitions(): Row[] {
    const s = this.settings;
    const toggle = (
      key: "showBar" | "allowHeadingOverflow" | "reverseHeadings" | "menuText" | "menuHighlight" | "menuBar",
      name: string,
      desc?: string,
    ): Row => ({
      name,
      desc,
      render: (row) => {
        row.addToggle((button) =>
          button.setValue(s[key]).onChange((value) => {
            s[key] = value;
            this.save();
          }),
        );
      },
    });
    const last = (key: "lastText" | "lastHighlight", name: string): Row => ({
      name,
      desc: s[key],
      render: (row) => {
        row.addButton((button) =>
          button.setButtonText("Reset").onClick(() => {
            s[key] = sanitize(null)[key];
            row.setDesc(s[key]);
            this.save();
          }),
        );
      },
    });
    const group = (key: PaletteKey, name: string, desc?: string): Row => ({
      name,
      desc,
      render: (row) => {
        this.palette(row, key);
      },
    });
    return [
      toggle("showBar", "Show formatting bar"),
      {
        name: "Default heading bar scope",
        render: (row) => {
          row.addDropdown((dropdown) =>
            dropdown.addOption("line", "Current line / selection")
              .addOption("all", "All headings in file")
              .setValue(s.headingScope)
              .onChange((value) => {
                s.headingScope = value === "all" ? "all" : "line";
                this.save();
              }),
          );
        },
      },
      toggle(
        "allowHeadingOverflow",
        "Allow heading overflow past H6",
        "Let heading demotion step H6 into H7+ (#######) so levels stay distinct until remapped.",
      ),
      toggle(
        "reverseHeadings",
        "Reverse heading buttons",
        "Make H+ remove a hash and H− add one. Commands stay the same.",
      ),
      last("lastText", "Last-used text color"),
      last("lastHighlight", "Last-used highlight color"),
      {
        name: "Context menu items",
        render: (row) => {
          row.setHeading();
        },
      },
      toggle("menuText", "Text color"),
      toggle("menuHighlight", "Highlight"),
      toggle("menuBar", "Show or hide formatting bar"),
      group("favoriteColors", "Favorite text colors", "These appear first in the picker."),
      group("paletteColors", "Text color palette"),
      group("highlights", "Highlight color palette", "The last two hex digits control opacity."),
    ];
  }

  private palette(row: Setting, key: PaletteKey) {
    row.setClass("mfb-palette");
    const list = row.settingEl.createDiv();
    const named = key === "highlights";
    const refresh = () => {
      this.save();
      draw();
    };
    const draw = () => {
      list.empty();
      const items = this.settings[key];
      items.forEach((item, index) => {
        const label = String(index + 1);
        const entry = new Setting(list).setName(label);
        if (typeof item !== "string") {
          entry.addText((field) => {
            field.inputEl.addClass("mfb-name");
            field.inputEl.setAttribute("aria-label", "Highlight name " + label);
            field.setValue(item.name);
            field.inputEl.onchange = () => {
              item.name = field.getValue().trim() || item.name;
              field.setValue(item.name);
              this.save();
            };
          });
        }
        let color = typeof item === "string" ? item : item.color;
        const update = (value: string) => {
          color = value;
          if (typeof item === "string") items[index] = value;
          else item.color = value;
          this.save();
        };
        entry.addText((field) => {
          field.inputEl.setAttribute("aria-label", "Hex color " + label);
          field.setValue(color);
          entry.addColorPicker((picker) => {
            picker.setValue(color.slice(0, 7)).onChange((value) => {
              const next = hex(value + color.slice(7), named);
              if (!next) return;
              field.setValue(next);
              update(next);
            });
            field.inputEl.onchange = () => {
              const next = hex(field.getValue(), named);
              if (!next) {
                new Notice(
                  named
                    ? "Enter a six- or eight-digit hex color with #."
                    : "Enter a six-digit hex color with #.",
                );
                field.setValue(color);
                return;
              }
              picker.setValue(next.slice(0, 7));
              field.setValue(next);
              update(next);
            };
          });
        });
        for (const step of [-1, 1]) {
          const other = index + step;
          entry.addExtraButton((button) =>
            button
              .setIcon(step < 0 ? "arrow-up" : "arrow-down")
              .setTooltip(step < 0 ? "Move up" : "Move down")
              .setDisabled(other < 0 || other >= items.length)
              .onClick(() => {
                if (other < 0 || other >= items.length) return;
                [items[index], items[other]] = [items[other], items[index]];
                refresh();
              }),
          );
        }
        entry.addExtraButton((button) =>
          button
            .setIcon("trash-2")
            .setTooltip("Delete color")
            .onClick(() => {
              items.splice(index, 1);
              refresh();
            }),
        );
      });
    };
    row.addButton((button) =>
      button.setButtonText("Add color").onClick(() => {
        if (key === "highlights")
          this.settings.highlights.push({ name: "New color", color: this.settings.lastHighlight });
        else this.settings[key].push(this.settings.lastText);
        refresh();
        list.lastElementChild?.querySelector("input")?.focus();
      }),
    );
    row.addButton((button) =>
      button.setButtonText("Reset to defaults").onClick(() => {
        const defaults = sanitize(null);
        if (key === "highlights") this.settings.highlights = defaults.highlights;
        else this.settings[key] = defaults[key];
        refresh();
      }),
    );
    draw();
  }
}
