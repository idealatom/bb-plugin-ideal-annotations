// The annotator inside a page of bb's Browser. It runs in bb's isolated world
// for the tab: page scripts share the DOM but cannot reach this code or
// `bb.postMessage`, and only real clicks and keys count.
import { createAnnotator, type AnnotatorHost } from "./annotator";
import { createPageCard, pickArea, type PageCardHost } from "./page-card";
import type { PageMessage, PageRequest } from "./schema";
import type { Area, Mark, ReplyButton, ShownImage, Target } from "./types";

type PageOptions = Pick<AnnotatorHost, "theme" | "colors" | "comment" | "sideChat"> & Pick<PageCardHost, "imageIcon" | "maxImages">;
type PageState = { replies: ReplyButton[]; marks: Mark[]; sideChat: boolean };
type PageAction = Extract<PageMessage, { action: unknown }>;
type PageHandle = {
  update(state: string): true;
  toggleArea(): boolean;
  file(request: number): Promise<PageFile>;
  answer(request: number, shown: ShownImage | null): void;
  dispose(): void;
};
/** A file as it leaves the page: its bytes as a data URL. */
type PageFile = { name: string; type: string; data: string };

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
  const post = ({ id, passage: { quote, occurrence }, context }: Target, action: PageAction["action"]) =>
    bb.postMessage({ id, passage: { quote, occurrence }, context, page: page(), action });

  const asked = new Map<number, { file: File | null; answer(shown: ShownImage | null): void }>();
  let requests = 0;
  const ask = (request: PageRequest["ask"], file: File | null = null) =>
    new Promise<ShownImage | null>((answer) => {
      asked.set(++requests, { file, answer });
      bb.postMessage({ request: requests, ask: request });
    });

  let marks: Mark[] = [];
  let sideChat = false;
  const annotator = create({
    ...options,
    zIndex: 2147483647,
    trustedOnly: true,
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
      shown: [],
      saved: !!mark,
      onSave: (text, images) => post(target, { kind: "comment", text, images }),
      onDelete: () => post(target, { kind: "remove" }),
      onClose: () => annotator.hold(null),
    });
    annotator.hold(target.range);
  }

  let stopPicking: (() => void) | null = null;
  async function capture({ x, y, width, height }: Area) {
    // The page without the picker has to be on screen first.
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
    const [fromLeft, fromTop] = [x + scrollX, y + scrollY];
    const shown = await ask({ kind: "capture", area: { x, y, width, height }, viewport: innerWidth });
    if (!shown) return;
    const frame = document.createElement("div");
    frame.style.cssText = `position:fixed;box-sizing:border-box;border:2px solid rgb(${options.colors[options.comment.color]})`;
    const anchor = () => {
      const [left, top] = [fromLeft - scrollX, fromTop - scrollY];
      Object.assign(frame.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      return { left, top, bottom: top + height };
    };
    card.open({
      anchor,
      text: "",
      images: [],
      shown: [shown],
      saved: false,
      onSave: (text, images) =>
        bb.postMessage({ id: null, passage: null, context: null, page: page(), action: { kind: "comment", text, images } }),
      onDelete: () => {},
      onClose: () => frame.remove(),
    });
    annotator.layer.prepend(frame);
  }

  let current = "";
  scope.__idealAnnotations = {
    update(state) {
      if (state === current) return true;
      current = state;
      const next = JSON.parse(state) as PageState;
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
    file(request) {
      const file = asked.get(request)!.file!;
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result as string });
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    },
    answer(request, shown) {
      asked.get(request)?.answer(shown);
      asked.delete(request);
    },
    dispose() {
      stopPicking?.();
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

/** Evaluates to true, or to false when the page has lost the annotator (it navigated or reloaded). */
export const updateExpression = (state: PageState) =>
  `globalThis.__idealAnnotations?.update(${JSON.stringify(JSON.stringify(state))}) ?? false`;

export const toggleAreaExpression = "globalThis.__idealAnnotations?.toggleArea() ?? false";

export const fileExpression = (request: number) => `globalThis.__idealAnnotations.file(${request})`;

export const answerExpression = (request: number, shown: ShownImage | null) =>
  `globalThis.__idealAnnotations?.answer(${request}, ${JSON.stringify(shown)})`;

export const disposeExpression = "globalThis.__idealAnnotations?.dispose()";
