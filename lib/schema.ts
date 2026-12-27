// The stored annotation, validated wherever it crosses a boundary.
import * as z from "zod/mini";
import { colorSchema, iconSchema } from "./replies";

/** Id of the mention provider: the server registers it, and every pill names it. */
export const MENTION_PROVIDER = "annotation";
/** bb's own plugin, and the name of its one tab. */
export const SIDE_CHAT = "side-chat";

const text = (max: number) => z.string().check(z.maxLength(max));
const path = z.string().check(z.minLength(1), z.maxLength(4096));
export const idSchema = z.string().check(z.regex(/^[\w-]{1,100}$/));

export const MAX_QUOTE = 20_000;
export const passageSchema = z.object({
  quote: z.string().check(z.trim(), z.minLength(1), z.maxLength(MAX_QUOTE)),
  occurrence: z.int().check(z.nonnegative()),
});

export const MAX_IMAGES = 10;
const imageSchema = z.object({ projectId: z.string().check(z.minLength(1)), path, name: text(500) });
const imagesSchema = z.array(imageSchema).check(z.maxLength(MAX_IMAGES));

/** See `Context`. Annotations saved by the first builds have none. */
const contextSchema = z._default(z.nullable(z.object({ before: text(500), after: text(500) })), null);

const areaSchema = z.object({ x: z.number(), y: z.number(), width: z.number().check(z.positive()), height: z.number().check(z.positive()) });

/** Where a passage was annotated. */
const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("message") }),
  z.object({
    kind: z.literal("file"),
    path,
    lines: z.optional(z.tuple([z.int(), z.int()])),
  }),
  /** `tab`: the title of the tab the diff was in. */
  z.object({ kind: z.literal("diff"), path, tab: z._default(text(500), "Diff") }),
  z.object({ kind: z.literal("tab"), title: text(500) }),
  z.object({ kind: z.literal("page"), url: text(8192), title: text(500) }),
  /** Part of a page as a picture, which is the annotation's first image; there is no quote. */
  z.object({ kind: z.literal("screenshot"), url: text(8192), title: text(500), area: z.optional(areaSchema) }),
]);
export type Source = z.infer<typeof sourceSchema>;

export const annotationSchema = z.extend(passageSchema, {
  id: idSchema,
  /** Empty for a screenshot. */
  quote: z.string().check(z.trim(), z.maxLength(MAX_QUOTE)),
  /** Key of the region to look for the passage in; see `Region`. */
  region: z.string().check(z.minLength(1), z.maxLength(9000)),
  source: sourceSchema,
  context: contextSchema,
  /** A copy, so editing the setting never changes what was already said. */
  reply: z.nullable(z.object({
    name: z.string(),
    text: z.string(),
    color: colorSchema,
    // Annotations saved by the first builds have none.
    icon: z._default(iconSchema, "check"),
  })),
  comment: text(10_000),
  /** Part of the comment. */
  images: z._default(imagesSchema, []),
});
export type Annotation = z.infer<typeof annotationSchema>;

/** Whether there is a comment to open, rather than only a quick reply. */
export const hasComment = ({ comment, images }: Pick<Annotation, "comment" | "images">) => comment !== "" || images.length > 0;

/** The part of an annotation a side chat starts from. */
export const excerptSchema = z.pick(annotationSchema, { quote: true, context: true, source: true });
export type Excerpt = z.infer<typeof excerptSchema>;

/** What the script in a Browser page needs from bb: an image, answered with a `ShownImage`. */
const pageRequestSchema = z.object({
  request: z.int(),
  ask: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("capture"), area: areaSchema, viewport: z.number().check(z.positive()) }),
    /** The page keeps the file, as messages are limited to 1 MB; bb fetches it by the request's number. */
    z.object({ kind: z.literal("upload") }),
    z.object({ kind: z.literal("preview"), image: imageSchema }),
  ]),
});
export type PageRequest = z.infer<typeof pageRequestSchema>;

/** What the user did in a Browser page. Page code cannot forge it, but it can shape the text. */
const pageActionSchema = z.object({
  /** For a comment, answered with whether it was saved: its form stays open until then. */
  request: z.optional(z.int()),
  id: z.nullable(idSchema),
  /** Null for a screenshot. */
  passage: z.nullable(passageSchema),
  context: contextSchema,
  page: z.object({
    url: text(8192),
    title: z.string().check(z.overwrite((title) => title.slice(0, 500))),
    /** For a screenshot: the part of the page it is of, from the top left of the whole page. */
    area: z.optional(areaSchema),
  }),
  /** The name of the quick reply that was pressed, or the comment that was saved. */
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("reply"), name: z.string() }),
    z.object({ kind: z.literal("comment"), text: text(10_000), images: imagesSchema, send: z.boolean() }),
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
