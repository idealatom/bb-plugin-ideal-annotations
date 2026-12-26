import { useEffect, useMemo, useRef, useState } from "react";
import { experimental_showErrorToast as showErrorToast, useComposers, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { createAnnotator, type Annotator } from "@/lib/annotator";
import { regionFor, regionOf, reveal, rootsOf, sourceOf, storedRegion, surfaceOf } from "@/lib/app-host";
import { attachedIds } from "@/lib/draft";
import { COMMENT_ICON, SIDE_CHAT_ICON } from "@/lib/icons";
import { useImages } from "@/lib/images";
import { isOnCross, stylePills } from "@/lib/pills";
import { buttonOf, COLORS, COMMENT_COLOR } from "@/lib/replies";
import { hasComment, MAX_QUOTE, MENTION_PROVIDER, type Annotation } from "@/lib/schema";
import { inSelectionMenu, keepSelectionMenuAtPointer, showSelectionMenu } from "@/lib/selection-menu";
import { threadOf, useSideChat } from "@/lib/side-chat";
import { annotationFor, markOf, showTooLong, useAnnotations, useChange, useQuickReplies, useSync } from "@/lib/store";
import type { Target } from "@/lib/types";
import { CommentCard } from "./CommentCard";
import { PillTooltip } from "./PillTooltip";

const THEME = {
  surface: "var(--popover)",
  text: "var(--popover-foreground)",
  muted: "var(--muted-foreground)",
  border: "var(--border)",
  hover: "var(--accent)",
};
const NATIVE_LABEL = "Add to chat";

type Editing = {
  annotation: Annotation;
  composer: PluginComposerApi;
  anchor: () => DOMRect | null;
};

let onSelectionReply: ((name: string) => void) | null = null;
/** Runs a quick reply pressed in bb's menu over the selected text. */
export const replyToSelection = (name: string) => onSelectionReply?.(name);

/** The annotation a mention pill stands for. */
function pillId(node: EventTarget | null): { id: string; pill: Element } | null {
  const pill = node instanceof Element ? node.closest("[data-prompt-mention-resource]") : null;
  if (!pill) return null;
  const resource = JSON.parse(pill.getAttribute("data-prompt-mention-resource")!) as { itemId?: string };
  const prefix = `${MENTION_PROVIDER}:`;
  return resource.itemId?.startsWith(prefix) ? { id: resource.itemId.slice(prefix.length), pill } : null;
}

/** Annotations in bb's own window: chat replies and whatever the side panel shows. */
export function AppAnnotations() {
  const composers = useComposers();
  const replies = useQuickReplies();
  const change = useChange();
  const askSideChat = useSideChat();
  const images = useImages();
  const annotator = useRef<Annotator>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [hovered, setHovered] = useState<{ id: string; pill: Element } | null>(null);
  const attached = useAnnotations([...new Set(composers.flatMap(attachedIds))]);
  const [preview] = useAnnotations(hovered ? [hovered.id] : []);
  useSync();

  const isAttached = ({ key }: PluginComposerApi, id: string) =>
    composers.some((composer) => composer.key === key && attachedIds(composer).includes(id));
  const marks = useMemo(
    () =>
      composers.flatMap((composer) => {
        const ids = attachedIds(composer);
        return attached
          .filter(({ id }) => ids.includes(id))
          .map((annotation) => ({ ...markOf(annotation), region: regionFor(composer, annotation.region) }));
      }),
    [composers, attached],
  );

  function forTarget({ id, passage, context, region, range }: Target) {
    const { composer } = surfaceOf(range.startContainer)!;
    return { composer, annotation: annotationFor(id, passage, context, storedRegion(region.key), sourceOf(range)) };
  }
  function openCard(target: Target) {
    const anchor = () => {
      const range = annotator.current?.rangeOfMark(target.id ?? "") ?? target.range;
      return [...range.getClientRects()].at(-1) ?? null;
    };
    annotator.current?.hold(target.range);
    setEditing({ ...forTarget(target), anchor });
  }
  function openSideChat(target: Target) {
    const { composer, panel } = surfaceOf(target.range.startContainer)!;
    void askSideChat(panel, threadOf(composer)!, forTarget(target).annotation);
  }
  function closeCard() {
    annotator.current?.hold(null);
    setEditing(null);
  }
  /** Ready for the user to type or dictate the rest of the message. */
  function focus(composer: PluginComposerApi) {
    if (matchMedia("(pointer: fine)").matches) composer.focus();
  }

  // The annotator and the listeners live as long as the window; they reach
  // the current render through this.
  const current = { replies, openCard, openSideChat, forTarget, change, focus, attached };
  const latest = useRef(current);
  latest.current = current;

  useEffect(() => {
    const reply = async (target: Target, name: string) => {
      const { forTarget, change, focus, replies } = latest.current;
      const { composer, annotation } = forTarget(target);
      if (await change.reply(composer, annotation, replies!.find((reply) => reply.name === name)!)) focus(composer);
    };
    const created = createAnnotator({
      theme: THEME,
      zIndex: 45,
      colors: COLORS,
      comment: { icon: COMMENT_ICON, color: COMMENT_COLOR },
      sideChat: { icon: SIDE_CHAT_ICON },
      trustedOnly: false,
      maxQuote: MAX_QUOTE,
      onTooLong: showTooLong,
      regionOf,
      rootsOf,
      onSelectionBar: (shown) => showSelectionMenu(!shown),
      onReply: reply,
      onComment: (target) => latest.current.openCard(target),
      onRemove: (target) => {
        const { forTarget, change, focus } = latest.current;
        const { composer, annotation } = forTarget(target);
        change.remove(composer, annotation);
        // Undo brings the annotation back from here.
        focus(composer);
      },
      onSideChat: (target) => latest.current.openSideChat(target),
    });
    annotator.current = created;
    onSelectionReply = (name) => {
      if (!created.withSelection((target) => void reply(target, name))) {
        showErrorToast({ error: null, fallbackMessage: "Only text inside one reply can be annotated" });
      }
    };
    const unstylePills = stylePills();
    const releaseMenu = keepSelectionMenuAtPointer(
      created.beside,
      (range) => !!(regionOf(range.startContainer) ?? regionOf(range.endContainer))?.hostMenu,
    );

    const stop = new AbortController();
    // bb's own "Add to chat" over a selection opens the comment too, instead of pasting the quote.
    const onNativeButton = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (button?.textContent?.trim() !== NATIVE_LABEL || !inSelectionMenu(button)) return;
      const open = (target: Target) => {
        document.getSelection()?.removeAllRanges();
        latest.current.openCard(target);
      };
      if (!created.withSelection(open)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onPillClick = (event: MouseEvent) => {
      const hit = pillId(event.target);
      const annotation = hit && latest.current.attached.find(({ id }) => id === hit.id);
      const composer = hit?.pill.closest("[contenteditable='true']") && surfaceOf(hit.pill)?.composer;
      if (!hit || !annotation || !composer) return;
      event.preventDefault();
      if (isOnCross(hit.pill, event)) {
        setHovered(null);
        return latest.current.change.remove(composer, annotation);
      }
      const range = created.rangeOfMark(annotation.id);
      if (range) reveal(range);
      setHovered(null);
      // A quick reply has nothing to edit.
      if (!hasComment(annotation)) return;
      created.hold(range);
      setEditing({ annotation, composer, anchor: () => hit.pill.getBoundingClientRect() });
    };
    const onPointerOver = (event: PointerEvent) => {
      const next = pillId(event.target);
      setHovered((current) => (current?.pill === next?.pill ? current : next));
    };
    window.addEventListener("click", onNativeButton, { capture: true, signal: stop.signal });
    // On touch bb acts when the finger is lifted, before there is a click.
    const onTouchUp = (event: PointerEvent) => event.pointerType !== "mouse" && onNativeButton(event);
    window.addEventListener("pointerup", onTouchUp, { capture: true, signal: stop.signal });
    document.addEventListener("click", onPillClick, { signal: stop.signal });
    document.addEventListener("pointerover", onPointerOver, { passive: true, signal: stop.signal });
    return () => {
      stop.abort();
      showSelectionMenu(true);
      releaseMenu();
      unstylePills();
      created.dispose();
      annotator.current = null;
      onSelectionReply = null;
    };
  }, []);

  useEffect(() => annotator.current?.setReplies((replies ?? []).map(buttonOf)), [replies]);
  useEffect(() => annotator.current?.setMarks(marks), [marks]);
  useEffect(() => {
    for (const composer of composers) {
      const ids = attachedIds(composer);
      images
        .bring(composer, attached.filter(({ id }) => ids.includes(id)).flatMap(({ images }) => images))
        .catch((error: unknown) => showErrorToast({ error, fallbackMessage: "Could not copy the images to this project" }));
    }
  }, [composers, attached, images]);

  return (
    <>
      {editing && (
        <CommentCard
          key={editing.annotation.id}
          mode={isAttached(editing.composer, editing.annotation.id) ? "edit" : "create"}
          quote={editing.annotation.quote}
          initialBody={editing.annotation.comment}
          initialImages={editing.annotation.images}
          screenshot={editing.annotation.source.kind === "screenshot"}
          onUpload={(file) => images.upload(editing.composer, file)}
          anchor={editing.anchor}
          onCancel={closeCard}
          onDelete={
            isAttached(editing.composer, editing.annotation.id)
              ? () => {
                  change.remove(editing.composer, editing.annotation);
                  closeCard();
                }
              : undefined
          }
          onSubmit={async (comment, images) => {
            if (!(await change.save(editing.composer, { ...editing.annotation, comment, images }))) return;
            closeCard();
            focus(editing.composer);
          }}
        />
      )}
      {hovered && preview && !editing && <PillTooltip annotation={preview} pill={hovered.pill} />}
    </>
  );
}
