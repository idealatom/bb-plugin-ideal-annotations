// Shared shapes. Type-only: nothing here may exist at runtime, because
// lib/annotator.ts and lib/page.ts are also sent to Browser pages as text.

export type Color = "green" | "red" | "amber" | "violet" | "blue" | "gray";

/** A quick reply as the annotator draws it; the icon is SVG paths. */
export type ReplyButton = { name: string; color: Color; icon: string[] };

/** A piece of text, found again by its words and which repeat of them it is. */
export type Passage = { quote: string; occurrence: number };

/** The text right before and after a passage that is only part of a line, so a lone word can be placed. */
export type Context = { before: string; after: string };

/** An image in a comment: an attachment uploaded to a bb project. */
export type Image = { projectId: string; path: string; name: string };
/** An image for a Browser page, which cannot load it from bb: with a small copy as a data URL. */
export type ShownImage = { image: Image; preview: string };

/** Part of a page, in its own pixels from the top left of what is visible. */
export type Area = { x: number; y: number; width: number; height: number };

/** What the annotator needs to draw one attached annotation. */
export type Mark = Passage & {
  id: string;
  /** Key of the region the passage is in; see `Region`. */
  region: string;
  color: Color;
  reply: string | null;
  comment: string;
  images: Image[];
  /**
   * For a source file: the line, and the text before the passage in it. bb renders a file only around the screen,
   * so which repeat a passage is changes as the user scrolls.
   */
  line?: { number: number; before: string };
};

/** A stretch of text that can be annotated: a reply, a file, a web page. */
export type Region = {
  key: string;
  root: Element | ShadowRoot;
  /** Offer the buttons on every hovered line, not only on selections. */
  lines: boolean;
  /** The host shows a menu of its own over selections here, and the quick replies are in it. */
  hostMenu: boolean;
  /** A side chat can be asked about text here. */
  sideChat: boolean;
};

export type Target = { region: Region; passage: Passage; context: Context | null; range: Range; id: string | null };

export type Theme = {
  surface: string;
  text: string;
  muted: string;
  border: string;
  hover: string;
};
