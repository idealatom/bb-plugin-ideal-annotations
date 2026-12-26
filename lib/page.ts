// The annotator inside a page of bb's Browser. It runs in bb's isolated world
// for the tab: page scripts share the DOM but cannot reach this code or
// `bb.postMessage`, and only real clicks and keys count.
import type { ExperimentalPluginBrowserPage } from "@get-bb/plugin-sdk/app";
import { createAnnotator, type AnnotatorHost } from "./annotator";
import { createPageCard, pickArea, type PageCardHost } from "./page-card";
import type { PageMessage, PageRequest } from "./schema";
import type { Area, Image, Mark, ReplyButton, ShownImage, Target, Theme } from "./types";

type PageOptions = Pick<AnnotatorHost, "colors" | "comment" | "sideChat" | "maxQuote"> & Pick<PageCardHost, "imageIcon" | "maxImages">;
type PageState = { theme: Theme; replies: ReplyButton[]; marks: Mark[]; sideChat: boolean };
/** What to show in a page: a passage, or the area a screenshot is of. */
type PageOrigin = { url: string; mark: Mark; area: Area | null };
type PageAction = Extract<PageMessage, { action: unknown }>;
/** An image that was asked for, or whether a comment was saved. */
type Answer = ShownImage | boolean | null;
type PageHandle = {
  update(state: string): true;
  toggleArea(): boolean;
  show(state: string): boolean;
  file(request: number): Promise<PageFile>;
  answer(request: number, answer: Answer): void;
  dispose(): void;
};
/** A file as it leaves the page: its bytes as a data URL. */
type PageFile = { name: string; type: string; data: string };

/** The Browser pages on screen. */
export const pages = new Set<ExperimentalPluginBrowserPage>();

/** Marks in a page all share one region: its body. */
export const PAGE_REGION = "page";

/** Also sent as text, like `createAnnotator`: uses only its arguments and page globals. */
function runInPage(
  create: typeof createAnnotator,
  createCard: typeof createPageCard,
  pick: typeof pickArea,
  bb: { postMessage(message: PageMessage): void },
  options: PageOptions,
) {
  const scope = globalThis as { __idealAnnotations?: PageHandle };
  scope.__idealAnnotations?.dispose();
  if (!document.body) return false;

  const page = () => ({ url: location.href.split("#")[0]!, title: document.title });
  const actionOn = (target: Target | null, action: PageAction["action"], area?: Area): PageAction => ({
    id: target?.id ?? null,
    passage: target && { quote: target.passage.quote, occurrence: target.passage.occurrence },
    context: target && target.context,
    // bb drops a message with an undefined value in it.
    page: { ...page(), ...(area && { area }) },
    action,
  });
  const post = (target: Target, action: PageAction["action"]) => bb.postMessage(actionOn(target, action));

  const asked = new Map<number, { file: File | null; answer(answer: Answer): void }>();
  // Not from zero: an answer for the page before this one must not fit a request of this one.
  let requests = Date.now() * 1000;
  const send = (message: (request: number) => PageMessage, file: File | null = null) =>
    new Promise<Answer>((answer) => {
      asked.set(++requests, { file, answer });
      bb.postMessage(message(requests));
    });
  const ask = (ask: PageRequest["ask"], file?: File) => send((request) => ({ request, ask }), file) as Promise<ShownImage | null>;
  const save = (target: Target | null, text: string, images: Image[], area?: Area) =>
    send((request) => ({ ...actionOn(target, { kind: "comment", text, images }, area), request })) as Promise<boolean>;

  let marks: Mark[] = [];
  let sideChat = false;
  // bb's colors, which `update` puts on the layer.
  const theme: Theme = {
    surface: "var(--surface)", text: "var(--text)", muted: "var(--muted)", border: "var(--border)", hover: "var(--hover)",
  };
  const annotator = create({
    ...options,
    theme,
    zIndex: 2147483647,
    trustedOnly: true,
    onTooLong: () => bb.postMessage({ tooLong: true }),
    regionOf(node) {
      const element = node instanceof Element ? node : node.parentElement;
      if (element?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return null;
      return { key: "page", root: document.body, lines: false, hostMenu: false, sideChat };
    },
    rootsOf: () => [document.body],
    onReply: (target, name) => post(target, { kind: "reply", name }),
    onComment: (target) => openCard(target),
    onRemove: (target) => post(target, { kind: "remove" }),
    onSideChat: (target) => post(target, { kind: "side-chat" }),
  });
  const card = createCard({
    ...options,
    theme,
    layer: annotator.layer,
    upload: (file) => ask({ kind: "upload" }, file),
    preview: (image) => ask({ kind: "preview", image }),
  });

  function openCard(target: Target) {
    const mark = marks.find(({ id }) => id === target.id);
    card.open({
      anchor: () => [...target.range.getClientRects()].at(-1) ?? null,
      text: mark?.comment ?? "",
      images: mark?.images ?? [],
      screenshot: null,
      saved: !!mark,
      onSave: (text, images) => save(target, text, images),
      onDelete: () => post(target, { kind: "remove" }),
      onClose: () => annotator.hold(null),
    });
    annotator.hold(target.range);
  }

  /** A frame around a part of the whole page; `place` keeps it there. */
  function frameOf({ x, y, width, height }: Area) {
    const frame = document.createElement("div");
    frame.style.cssText = `position:fixed;box-sizing:border-box;border:2px solid rgb(${options.colors[options.comment.color]})`;
    const place = () => {
      const [left, top] = [x - scrollX, y - scrollY];
      Object.assign(frame.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      return { left, top, bottom: top + height };
    };
    return { frame, place };
  }

  let unframe = () => {};
  /** Frames the area a screenshot is of, until the next press. */
  function showArea(area: Area) {
    unframe();
    const stop = new AbortController();
    const { frame, place } = frameOf(area);
    unframe = () => {
      stop.abort();
      frame.remove();
    };
    document.addEventListener("pointerdown", unframe, { capture: true, signal: stop.signal });
    document.addEventListener("scroll", place, { capture: true, passive: true, signal: stop.signal });
    scrollTo({ left: 0, top: area.y - Math.max(0, innerHeight - area.height) / 2, behavior: "instant" });
    place();
    annotator.layer.prepend(frame);
  }

  let stopPicking: (() => void) | null = null;
  async function capture({ x, y, width, height }: Area) {
    // The page without the picker has to be on screen first.
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
    const area = { x: x + scrollX, y: y + scrollY, width, height };
    const shown = await ask({ kind: "capture", area: { x, y, width, height }, viewport: innerWidth });
    if (!shown) return;
    const { frame, place } = frameOf(area);
    card.open({
      anchor: place,
      text: "",
      images: [],
      screenshot: shown,
      saved: false,
      onSave: (text, images) => save(null, text, images, area),
      onDelete: () => {},
      onClose: () => frame.remove(),
    });
    annotator.layer.prepend(frame);
  }

  scope.__idealAnnotations = {
    update(state) {
      const next = JSON.parse(state) as PageState;
      const { style } = annotator.layer.host as HTMLElement;
      for (const [name, color] of Object.entries(next.theme)) style.setProperty(`--${name}`, color);
      marks = next.marks;
      sideChat = next.sideChat;
      annotator.setReplies(next.replies);
      annotator.setMarks(next.marks);
      return true;
    },
    /** Starts picking an area to take a screenshot of, or gives up; returns whether it is on. */
    toggleArea() {
      if (stopPicking) {
        stopPicking();
        return false;
      }
      stopPicking = pick(annotator.layer, options.colors[options.comment.color], (area) => {
        stopPicking = null;
        bb.postMessage({ picking: false });
        if (area) void capture(area);
      });
      return true;
    },
    /** Shows where an annotation is from; false while the page is another one, or has no such text yet. */
    show(state) {
      const { url, mark, area } = JSON.parse(state) as PageOrigin;
      if (page().url !== url) return false;
      unframe();
      const range = annotator.reveal(mark.quote ? mark : null);
      if (area) showArea(area);
      if (!mark.quote) return true;
      range?.startContainer.parentElement!.scrollIntoView({ block: "center", behavior: "instant" });
      return range !== null;
    },
    file(request) {
      const file = asked.get(request)!.file!;
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result as string });
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    },
    answer(request, answer) {
      asked.get(request)?.answer(answer);
      asked.delete(request);
    },
    dispose() {
      stopPicking?.();
      unframe();
      card.dispose();
      annotator.dispose();
      delete scope.__idealAnnotations;
    },
  };
  return true;
}

/** Installs the annotator in the page; evaluates to false while the document has no body yet. */
export const installExpression = (options: PageOptions) =>
  `(${runInPage})(${createAnnotator}, ${createPageCard}, ${pickArea}, bb, ${JSON.stringify(options)})`;

/** Whether the page has the annotator; it loses it when it navigates or reloads. */
export const installedExpression = "!!globalThis.__idealAnnotations";

/** Evaluates to false when the page has no annotator. */
export const updateExpression = (state: PageState) =>
  `globalThis.__idealAnnotations?.update(${JSON.stringify(JSON.stringify(state))}) ?? false`;

export const showExpression = (origin: PageOrigin) =>
  `globalThis.__idealAnnotations?.show(${JSON.stringify(JSON.stringify(origin))}) ?? false`;

export const toggleAreaExpression = "globalThis.__idealAnnotations?.toggleArea() ?? false";

export const fileExpression = (request: number) => `globalThis.__idealAnnotations.file(${request})`;

export const answerExpression = (request: number, answer: Answer) =>
  `globalThis.__idealAnnotations?.answer(${request}, ${JSON.stringify(answer)})`;

export const disposeExpression = "globalThis.__idealAnnotations?.dispose()";
