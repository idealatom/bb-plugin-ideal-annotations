// The stored annotation, validated wherever it crosses a boundary.
import { z } from "zod";
import { colorSchema, iconSchema } from "./replies";

/** Id of the mention provider: the server registers it, and every pill names it. */
export const MENTION_PROVIDER = "annotation";
/** bb's own plugin, and the name of its one tab. */
export const SIDE_CHAT = "side-chat";

export const idSchema = z.string().regex(/^[\w-]{1,100}$/);

export const MAX_QUOTE = 20_000;
export const passageSchema = z.object({
  quote: z.string().trim().min(1).max(MAX_QUOTE),
  occurrence: z.number().int().min(0),
});

export const MAX_IMAGES = 10;
const imageSchema = z.object({ projectId: z.string().min(1), path: z.string().min(1).max(4096), name: z.string().max(500) });

/** See `Context`. Annotations saved by the first builds have none. */
const contextSchema = z.object({ before: z.string().max(500), after: z.string().max(500) }).nullable().default(null);

const areaSchema = z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() });

/** Where a passage was annotated. */
const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("message") }),
  z.object({
    kind: z.literal("file"),
    path: z.string().min(1).max(4096),
    lines: z.tuple([z.number().int(), z.number().int()]).optional(),
  }),
  /** `tab`: the title of the tab the diff was in. */
  z.object({ kind: z.literal("diff"), path: z.string().min(1).max(4096), tab: z.string().max(500).default("Diff") }),
  z.object({ kind: z.literal("tab"), title: z.string().max(500) }),
  z.object({ kind: z.literal("page"), url: z.string().max(8192), title: z.string().max(500) }),
  /** Part of a page as a picture, which is the annotation's first image; there is no quote. */
  z.object({ kind: z.literal("screenshot"), url: z.string().max(8192), title: z.string().max(500), area: areaSchema.optional() }),
]);
export type Source = z.infer<typeof sourceSchema>;

export const annotationSchema = passageSchema.extend({
  id: idSchema,
  /** Empty for a screenshot. */
  quote: z.string().trim().max(MAX_QUOTE),
  /** Key of the region to look for the passage in; see `Region`. */
  region: z.string().min(1).max(9000),
  source: sourceSchema,
  context: contextSchema,
  /** A copy, so editing the setting never changes what was already said. */
  reply: z
    .object({
      name: z.string(),
      text: z.string(),
      color: colorSchema,
      // Annotations saved by the first builds have none.
      icon: iconSchema.default("check"),
    })
    .nullable(),
  comment: z.string().max(10_000),
  /** Part of the comment. */
  images: z.array(imageSchema).max(MAX_IMAGES).default([]),
});
export type Annotation = z.infer<typeof annotationSchema>;

/** Whether there is a comment to open, rather than only a quick reply. */
export const hasComment = ({ comment, images }: Pick<Annotation, "comment" | "images">) => comment !== "" || images.length > 0;

/** The part of an annotation a side chat starts from. */
export const excerptSchema = annotationSchema.pick({ quote: true, context: true, source: true });
export type Excerpt = z.infer<typeof excerptSchema>;

/** What the script in a Browser page needs from bb: an image, answered with a `ShownImage`. */
const pageRequestSchema = z.object({
  request: z.number().int(),
  ask: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("capture"), area: areaSchema, viewport: z.number().positive() }),
    /** The page keeps the file, as messages are limited to 1 MB; bb fetches it by the request's number. */
    z.object({ kind: z.literal("upload") }),
    z.object({ kind: z.literal("preview"), image: imageSchema }),
  ]),
});
export type PageRequest = z.infer<typeof pageRequestSchema>;

/** What the user did in a Browser page. Page code cannot forge it, but it can shape the text. */
const pageActionSchema = z.object({
  /** For a comment, answered with whether it was saved: its form stays open until then. */
  request: z.number().int().optional(),
  id: idSchema.nullable(),
  /** Null for a screenshot. */
  passage: passageSchema.nullable(),
  context: contextSchema,
  page: z.object({
    url: z.string().max(8192),
    title: z.string().transform((title) => title.slice(0, 500)),
    /** For a screenshot: the part of the page it is of, from the top left of the whole page. */
    area: areaSchema.optional(),
  }),
  /** The name of the quick reply that was pressed, or the comment that was saved. */
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("reply"), name: z.string() }),
    z.object({ kind: z.literal("comment"), text: z.string().max(10_000), images: z.array(imageSchema).max(MAX_IMAGES) }),
    z.object({ kind: z.literal("remove") }),
    z.object({ kind: z.literal("side-chat") }),
  ]),
});
export const pageMessageSchema = z.union([
  pageActionSchema,
  pageRequestSchema,
  /** The user picked an area of the page, or gave up. */
  z.object({ picking: z.literal(false) }),
  /** More text was selected than an annotation can hold. */
  z.object({ tooLong: z.literal(true) }),
]);
export type PageMessage = z.input<typeof pageMessageSchema>;
