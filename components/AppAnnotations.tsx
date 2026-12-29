import { useEffect, useMemo, useRef, useState } from "react";
import { experimental_showErrorToast as showErrorToast, useComposers, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { createAnnotator, type Annotator, type CommentAnchor } from "@/lib/annotator";
import { hoverNode, regionFor, regionOf, rootsOf, sourceOf, storedRegion, surfaceOf } from "@/lib/app-host";
import { attachedIds } from "@/lib/draft";
import { COMMENT_ICON, SIDE_CHAT_ICON } from "@/lib/icons";
import { releaseImages, useImages } from "@/lib/images";
import { originMark, useOrigin } from "@/lib/origin";
import { isOnCross, stylePills } from "@/lib/pills";
import { buttonOf, COLORS, COMMENT_COLOR } from "@/lib/replies";
import { hasComment, MAX_QUOTE, MENTION_PROVIDER, type Annotation } from "@/lib/schema";
import { inSelectionMenu, keepSelectionMenuAtPointer, showSelectionMenu } from "@/lib/selection-menu";
import { threadOf, useSideChat } from "@/lib/side-chat";
import { annotationFor, markOf, showTooLong, useAnnotations, useChange, useFind, useQuickReplies, useSync } from "@/lib/store";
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
  /** It has a pill already, rather than being new. */
  attached: boolean;
  composer: PluginComposerApi;
  anchor: CommentAnchor;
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
  const find = useFind();
  const showOrigin = useOrigin();
  const images = useImages();
  const annotator = useRef<Annotator>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [hovered, setHovered] = useState<{ id: string; pill: Element } | null>(null);
  const attached = useAnnotations([...new Set(composers.flatMap(attachedIds))]);
  const [found] = useAnnotations(hovered ? [hovered.id] : []);
  const preview = editing ? undefined : found;
  useSync();

  /** The composer a pill is in. The editor of a queued message has no marker of its own to find it by. */
  const composerOf = (pill: Element, id: string) =>
    [surfaceOf(pill)?.composer, ...composers].find((composer) => composer && attachedIds(composer).includes(id));
  const marks = useMemo(
    () =>
      composers.flatMap((composer) => {
        const ids = attachedIds(composer);
        return attached
          .filter(({ id, source }) => ids.includes(id) && source.kind !== "page" && source.kind !== "screenshot")
          .map((annotation) => ({ ...markOf(annotation), region: regionFor(composer, annotation.region) }));
      }),
    [composers, attached],
  );

  function forTarget({ id, passage, context, region, range }: Target) {
    const { composer } = surfaceOf(range.startContainer)!;
    return { composer, annotation: annotationFor(id, passage, context, storedRegion(region.key), sourceOf(range)) };
  }
  function openCard(target: Target, anchor: CommentAnchor) {
    annotator.current?.hold(target.range);
    const { composer, annotation } = forTarget(target);
    setEditing({ composer, annotation, attached: attachedIds(composer).includes(annotation.id), anchor });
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
  const current = { replies, openCard, openSideChat, forTarget, change, focus, composerOf, editing, closeCard, find, showOrigin };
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
      hoverNode,
      regionOf,
      rootsOf,
      onSelectionBar: (shown) => showSelectionMenu(!shown),
      onReply: reply,
      onComment: (target, anchor) => latest.current.openCard(target, anchor),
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
    let touched = false;
    const onNativeButton = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (button?.textContent?.trim() !== NATIVE_LABEL || !inSelectionMenu(button)) return;
      if (!created.commentSelection(event, button)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onPillClick = async (event: MouseEvent) => {
      const hit = pillId(event.target);
      const surface = hit && surfaceOf(hit.pill);
      if (!surface) return;
      event.preventDefault();
      const { id, pill } = hit;
      const cross = isOnCross(pill, event);
      setHovered(null);
      // The next press, also on another pill, means that the user wants something else.
      const press = new AbortController();
      document.addEventListener("pointerdown", () => press.abort(), { capture: true, once: true });
      const annotation = await latest.current.find(id).catch((error) => void showErrorToast({ error, fallbackMessage: "Could not load this annotation" }));
      if (!annotation) return;
      // A sent message keeps its pills as they are.
      const composer = pill.closest("[contenteditable='true']") && latest.current.composerOf(pill, id);
      if (composer && cross) return latest.current.change.remove(composer, annotation);
      // A quick reply has nothing to edit.
      const edits = composer && hasComment(annotation);
      if (edits) setEditing({ annotation, attached: true, composer, anchor: () => pill.getBoundingClientRect() });
      const range = await latest.current.showOrigin(created, surface, annotation, press.signal);
      if (!edits || latest.current.editing?.annotation.id !== id) return;
      if (pill.isConnected) created.hold(range);
      // The annotation is from another thread, which is on screen now instead of this message box.
      else latest.current.closeCard();
    };
    const onPointerOver = (event: PointerEvent) => {
      const next = pillId(event.target);
      setHovered((current) => (current?.pill === next?.pill ? current : next));
    };
    // On touch bb acts when the finger is lifted, and ignores the click that follows.
    const onTouchUp = (event: PointerEvent) => {
      if (event.pointerType === "mouse") return;
      onNativeButton(event);
      touched = event.defaultPrevented;
    };
    const onNativeClick = (event: MouseEvent) => {
      if (touched) touched = false;
      else onNativeButton(event);
    };
    window.addEventListener("click", onNativeClick, { capture: true, signal: stop.signal });
    // On the document, after the annotator, which has to see that the finger is up.
    document.addEventListener("pointerup", onTouchUp, { capture: true, signal: stop.signal });
    document.addEventListener("click", onPillClick, { signal: stop.signal });
    document.addEventListener("pointerover", onPointerOver, { passive: true, signal: stop.signal });
    return () => {
      stop.abort();
      showSelectionMenu(true);
      releaseMenu();
      releaseImages();
      unstylePills();
      created.dispose();
      annotator.current = null;
      onSelectionReply = null;
    };
  }, []);

  useEffect(() => annotator.current?.setReplies((replies ?? []).map(buttonOf)), [replies]);
  useEffect(() => annotator.current?.setMarks(marks), [marks]);
  // The passage lights up along with the tooltip, where it is on screen: nothing opens or scrolls.
  useEffect(() => {
    annotator.current?.point(hovered && preview ? originMark(surfaceOf(hovered.pill), preview) : null);
  }, [hovered, preview]);
  /** The composers whose user knows that images could not be copied: every change of the draft tries again. */
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const composer of composers) {
      const ids = attachedIds(composer);
      const draft = `${composer.key} ${composer.scope.projectId}`;
      const files = attached.filter(({ id }) => ids.includes(id)).flatMap(({ images }) => images);
      if (!files.length) {
        told.current.delete(draft);
        continue;
      }
      images.bring(composer, files).then(
        () => told.current.delete(draft),
        (error: unknown) => {
          if (!told.current.has(draft)) showErrorToast({ error, fallbackMessage: "Could not copy the images to this project" });
          told.current.add(draft);
        },
      );
    }
  }, [composers, attached, images]);

  return (
    <>
      {editing && (
        <CommentCard
          key={editing.annotation.id}
          mode={editing.attached ? "edit" : "create"}
          quote={editing.annotation.quote}
          initialBody={editing.annotation.comment}
          initialImages={editing.annotation.images}
          screenshot={editing.annotation.source.kind === "screenshot"}
          onUpload={(file) => images.upload(editing.composer, file)}
          anchor={editing.anchor}
          onCancel={closeCard}
          onDelete={
            editing.attached
              ? () => {
                  change.remove(editing.composer, editing.annotation);
                  closeCard();
                }
              : undefined
          }
          onSubmit={async (comment, images, send) => {
            if (!(await change.comment(editing.composer, editing.annotation, comment, images))) return;
            if (send) void change.send(editing.composer);
            // The user can have closed it, and opened another one, in the meantime.
            if (latest.current.editing !== editing) return;
            closeCard();
            focus(editing.composer);
          }}
        />
      )}
      {hovered && preview && <PillTooltip annotation={preview} pill={hovered.pill} />}
    </>
  );
}
