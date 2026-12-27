// Adapted from Inline Comments by Boros Máté (WTFPL),
// https://github.com/qwadrox/bb-plugin-inline-comments
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  experimental_showErrorToast as showErrorToast,
  experimental_VoiceInputTextarea as VoiceInputTextarea,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import type { CommentAnchor } from "@/lib/annotator";
import { IMAGE_ICON } from "@/lib/icons";
import { imagesIn } from "@/lib/images";
import { MAX_IMAGES } from "@/lib/schema";
import type { Image } from "@/lib/types";
import { cn } from "@/lib/utils";
import { CommentImages } from "./CommentImages";
import { PathIcon } from "./PathIcon";

const GAP = 6;
const MARGIN = 8;
// Smaller differences between the layout and visual viewport are browser
// chrome (URL bar), not an on-screen keyboard.
const MIN_KEYBOARD_PX = 80;

/** Keeps the card next to `anchor` (below it, or above when there is no room) while the page scrolls. */
function useAnchoredPosition(anchor: CommentAnchor, enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const card = ref.current;
      if (!card) return;
      const { width, height } = card.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = anchor(width);
      if (rect.width === 0 && rect.height === 0) {
        // Nothing to point at: sit above the composer, centered.
        setStyle({ left: Math.max(MARGIN, (vw - width) / 2), bottom: 160 });
        return;
      }
      const below = rect.bottom + GAP;
      const top =
        below + height <= vh - MARGIN || rect.top - GAP - height < MARGIN
          ? below
          : rect.top - GAP - height;
      const left = Math.min(Math.max(MARGIN, rect.left), vw - width - MARGIN);
      setStyle({ left, top: Math.min(Math.max(MARGIN, top), vh - height - MARGIN) });
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    const observer = new ResizeObserver(queue);
    if (ref.current) observer.observe(ref.current);
    window.addEventListener("scroll", queue, true);
    window.addEventListener("resize", queue);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", queue, true);
      window.removeEventListener("resize", queue);
    };
  }, [anchor, enabled]);

  return { ref, style };
}

/** Height of the on-screen keyboard covering the bottom of the layout viewport, or 0. */
function useKeyboardInset(enabled: boolean) {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || !viewport) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const covered = Math.round(
        document.documentElement.clientHeight - (viewport.height + viewport.offsetTop),
      );
      setInset(viewport.scale === 1 && covered >= MIN_KEYBOARD_PX ? covered : 0);
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    viewport.addEventListener("resize", queue);
    viewport.addEventListener("scroll", queue);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", queue);
      viewport.removeEventListener("scroll", queue);
    };
  }, [enabled]);

  return enabled ? inset : 0;
}

export function CommentCard({
  mode,
  quote,
  initialBody,
  initialImages,
  screenshot,
  anchor,
  onUpload,
  onSubmit,
  onDelete,
  onCancel,
}: {
  mode: "create" | "edit";
  quote: string;
  initialBody: string;
  initialImages: Image[];
  /** The first image is what the comment is about, so it cannot be removed. */
  screenshot: boolean;
  anchor: CommentAnchor;
  onUpload: (file: File) => Promise<Image>;
  /** `send`: send the message right away too. Settles when the comment is saved, which closes the card, or has failed to. */
  onSubmit: (body: string, images: Image[], send: boolean) => Promise<void>;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  // Phones get a sheet above the keyboard: the selection is usually hidden by
  // the keyboard anyway, so the sheet repeats the quoted passage.
  const sheet = useIsCompactViewport();
  const touch = usePointerCoarse();
  const [body, setBody] = useState(initialBody);
  const [images, setImages] = useState(initialImages);
  const [uploading, setUploading] = useState(0);
  const [recording, setRecording] = useState(false);
  /** What is changed while the comment is being saved would be lost. */
  const [saving, setSaving] = useState(false);
  const { ref, style } = useAnchoredPosition(anchor, !sheet);
  const keyboardInset = useKeyboardInset(sheet);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirty = body !== initialBody || images !== initialImages;
  const holdOpenRef = useRef(false);
  holdOpenRef.current = dirty || recording || saving || uploading > 0;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    // On touch the native selection handles and callout would sit on top of
    // the sheet; the passage stays painted as the pending highlight.
    if (sheet) window.getSelection()?.removeAllRanges();
    // The selection menu returns focus after it closes; take it back once.
    const frame = requestAnimationFrame(() => {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
    return () => cancelAnimationFrame(frame);
    // Only on open.
  }, []);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const max = sheet ? Math.round(window.innerHeight * 0.3) : 180;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, max)}px`;
  }, [body, sheet, keyboardInset]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current?.contains(event.target as Node)) return;
      if (!holdOpenRef.current) cancelRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [ref]);

  /** Uploads the images among the files; false when there are none. */
  const addFiles = (files: Iterable<File>) => {
    const found = saving ? [] : imagesIn(files);
    for (const file of found.slice(0, MAX_IMAGES - images.length - uploading)) {
      setUploading((count) => count + 1);
      onUpload(file)
        .then(
          (image) => setImages((current) => [...current, image]),
          (error: unknown) => showErrorToast({ error, fallbackMessage: "Could not add the image" }),
        )
        .finally(() => setUploading((count) => count - 1));
    }
    return found.length > 0;
  };

  const empty = body.trim() === "" && images.length === 0;
  const canSubmit = !saving && !recording && uploading === 0 && !empty && (mode === "create" || dirty);
  const submit = (send: boolean) => {
    if (!canSubmit) return;
    setSaving(true);
    void onSubmit(body.trim(), images, send).finally(() => setSaving(false));
  };

  const sheetStyle: CSSProperties = {
    bottom: keyboardInset,
    paddingBottom: keyboardInset ? undefined : "env(safe-area-inset-bottom)",
  };

  const card = (
    <div
      ref={ref}
      role="dialog"
      aria-label={mode === "create" ? "Add comment" : "Edit comment"}
      style={sheet ? sheetStyle : style}
      className={cn(
        "fixed z-50 overflow-hidden border border-border bg-popover text-sm text-popover-foreground shadow-lg",
        sheet
          ? "inset-x-0 rounded-t-xl border-x-0 border-b-0"
          : "w-[min(28rem,calc(100vw-1rem))] rounded-lg",
      )}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !recording) {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
      onPaste={(event) => {
        event.stopPropagation();
        if (addFiles(event.clipboardData.files)) event.preventDefault();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        addFiles(event.dataTransfer.files);
      }}
    >
      {sheet && (
        <p className="mx-3 mt-3 line-clamp-2 break-words border-l-2 border-border pl-2 text-sm leading-5 text-muted-foreground">
          {quote}
        </p>
      )}
      <CommentImages
        images={images}
        loading={uploading}
        fixed={screenshot ? images[0] : undefined}
        onRemove={(removed) => !saving && setImages((current) => current.filter((image) => image !== removed))}
        className="px-3 pt-2.5"
      />
      <VoiceInputTextarea
        ref={textareaRef}
        aria-label="Comment"
        rows={sheet ? 2 : 1}
        maxLength={10000}
        readOnly={saving}
        value={body}
        placeholder="Add a comment"
        // 16px on phones keeps iOS from zooming in when the field is focused.
        // Our padding outranks the room bb reserves for its voice controls, so
        // keep the microphone clear here: on the right while idle, and a row
        // below the text while the recording controls span the field.
        className={cn(
          "block w-full resize-none bg-transparent pl-3 text-foreground outline-none placeholder:text-muted-foreground",
          sheet ? "pt-3 text-base leading-6" : "pt-2.5 text-sm leading-5",
          touch ? "pr-10" : "pr-8",
          recording ? (touch ? "pb-14" : "pb-12") : sheet ? "pb-3" : "pb-2.5",
        )}
        onValueChange={setBody}
        onVoiceInputActiveChange={setRecording}
        onKeyDown={(event) => {
          // On touch keyboards Return adds a line; the Add button submits.
          if (touch || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
            return;
          }
          event.preventDefault();
          submit(mode === "create" && (event.ctrlKey || event.metaKey));
        }}
      />
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-t border-border",
          sheet ? "px-2 py-2" : "px-1.5 py-1.5",
        )}
      >
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Attach images"
            className={cn("text-muted-foreground", touch ? "h-10 px-3" : "h-7 px-1.5")}
            onClick={() => fileInputRef.current?.click()}
          >
            <PathIcon paths={IMAGE_ICON} className="size-4" />
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              addFiles(event.target.files ?? []);
              event.target.value = "";
            }}
          />
          {onDelete && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={recording}
              className={cn(
                "gap-1.5 text-muted-foreground hover:text-destructive",
                touch ? "h-10 px-3" : "h-7 px-2",
              )}
              onClick={onDelete}
            >
              <Icon name="Trash2" className={touch ? "size-4" : "size-3.5"} aria-hidden />
              Delete
            </Button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
                className={touch ? "h-10 px-3" : "h-7 px-2"}
            onClick={onCancel}
          >
            Cancel
          </Button>
          {mode === "create" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canSubmit}
              className={touch ? "h-10 px-4" : "h-7 px-2.5"}
              onClick={() => submit(true)}
            >
              Send
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            className={touch ? "h-10 px-4" : "h-7 px-2.5"}
            onClick={() => submit(false)}
          >
            {mode === "create" ? "Add" : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );

  if (!sheet) return card;
  // A scrim keeps taps meant to dismiss the sheet from also following links or
  // opening menus underneath it.
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-50 bg-black/20" />
      {card}
    </>
  );
}
