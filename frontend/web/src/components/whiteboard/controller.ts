import type { StickyColor } from "./palette";
import type { TemplateKey, WbLink } from "./types";
import type { Pin } from "./view";

/**
 * What the board's header and panels may ask of the canvas. The canvas (and the editor package behind it) loads on
 * its own after the page paints; the header holds only this handle, so it never imports the editor.
 */
export interface BoardController {
  /** A new sticky at the pointer (or the middle of the view), selected and ready for typing (Enter). */
  addSticky: (color: StickyColor) => void;
  /** Recolours the selected stickies. */
  recolor: (color: StickyColor) => void;
  /** Places a template (the work module's, in the reader's language) in the middle of the view. */
  insertTemplate: (key: TemplateKey) => Promise<void>;
  /** New stickies, one per text, in a grid in the middle of the view (AI ideas). */
  addStickies: (texts: string[], color?: StickyColor) => void;
  /** A wide grey note with a text (an AI summary). */
  addNote: (text: string) => void;
  /** Moves stickies into titled columns, one per group (AI grouping). */
  arrange: (groups: { title: string; elementIds: string[] }[]) => void;
  /** Gives linked stickies their task's address and shows the badges. */
  setLinks: (links: WbLink[]) => void;
  exportImage: (kind: "png" | "svg") => Promise<void>;
  /** Saves now if anything changed (before the AI reads the board, before leaving). */
  save: () => Promise<void>;
  /** Follows a collaborator's view (their client id from `Presence`), or stops following (null). */
  follow: (clientId: number | null) => void;
  /** Brings a comment's pin into view if it is off screen (or under an edge). */
  showPin: (pin: Pin) => void;
  /** Where a comment started from the keyboard goes: on the selected shape, else the middle of the view. */
  pinHere: () => Pin;
}

/** A comment thread as the canvas pins it. */
export interface PinThread {
  id: string;
  pin: Pin;
  authorId: string;
  /** Comments in the thread (the first one and its replies). */
  count: number;
  resolved: boolean;
  /** The first comment's opening words, for the pin's name. */
  excerpt: string;
}

/** A selected sticky, for "Create tasks". */
export interface SelectedSticky {
  id: string;
  text: string;
  linked: boolean;
}

export type SaveState = "idle" | "saving" | "saved" | "error";

export interface Presence {
  clientId: number;
  id: string;
  name: string;
}
