// Local v1 types keep Bar Organizer optional.
import type { EventRef, MarkdownView } from "obsidian";
export type Placement = "top" | "status" | "header";
export type ViewMode = "source" | "preview";
export interface BarSectionContext {
  placement: Placement;
  compact: boolean;
  closePopover?: () => void;
}
export interface BarSection {
  id: string;
  label: string;
  icon?: string;
  order?: number;
  modes?: ViewMode[];
  render(
    view: MarkdownView,
    container: HTMLElement,
    ctx: BarSectionContext,
  ): (() => void) | void;
  getBadge?(view: MarkdownView): string | null;
  onCompactClick?(view: MarkdownView, anchor: HTMLElement): void;
}
export interface BarOrganizerApi {
  readonly version: 1;
  registerSection(section: BarSection): () => void;
  unregisterSection(id: string): void;
  isHosting(id: string): boolean;
  isVisible(): boolean;
  getPlacement(): Placement;
  refresh(id?: string): void;
}

declare module "obsidian" {
  interface Workspace {
    on(name: "bar-organizer:ready" | "bar-organizer:change", callback: (api: BarOrganizerApi) => void): EventRef;
    on(name: "bar-organizer:unload", callback: (api?: BarOrganizerApi) => void): EventRef;
  }
}
