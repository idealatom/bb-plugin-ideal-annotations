// Annotations known to this window, and the two ways to change them.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  experimental_showErrorToast as showErrorToast,
  useRealtime,
  useRpc,
  useSdk,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../contract";
import { attach, detach, isAttached } from "./draft";
import { COMMENT_COLOR, type QuickReply } from "./replies";
import { hasComment, MAX_QUOTE, SIDE_CHAT, type Annotation, type Source } from "./schema";
import type { Context, Mark, Passage } from "./types";

const known = new Map<string, Annotation>();
// Keep open drafts and previews, plus a small history for revisiting sent pills.
const active = new Set<string[]>();
const HISTORY = 64;
/** Null until loaded. */
let quickReplies: QuickReply[] | null = null;
/** Whether bb's Side chat plugin is there to be asked. */
let sideChat = false;
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function put(annotations: Annotation[]) {
  for (const annotation of annotations) {
    known.delete(annotation.id);
    known.set(annotation.id, annotation);
  }
  if (known.size > HISTORY) {
    const keep = new Set([...active].flat());
    for (const id of known.keys()) {
      if (known.size <= keep.size + HISTORY) break;
      if (!keep.has(id)) known.delete(id);
    }
  }
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The annotations with these ids, loading the ones this window has not seen. */
export function useAnnotations(ids: string[]): Annotation[] {
  const rpc = useRpc<typeof rpcContract>();
  const current = useSyncExternalStore(subscribe, () => version);
  const wanted = ids.join();
  const missing = ids.filter((id) => !known.has(id)).join();

  useEffect(() => {
    if (!wanted) return;
    const current = wanted.split(",");
    active.add(current);
    return () => void active.delete(current);
  }, [wanted]);

  useEffect(() => {
    if (!missing) return;
    rpc.call("get", { ids: missing.split(",") }).then(
      ({ annotations }) => put(annotations),
      (error: unknown) => showErrorToast({ error, fallbackMessage: "Could not load annotations" }),
    );
  }, [rpc, missing]);

  return useMemo(
    () => wanted.split(",").flatMap((id) => known.get(id) ?? []),
    // `current` stands for the contents of `known`.
    [wanted, current],
  );
}

/** Loads one annotation. */
export function useFind() {
  const rpc = useRpc<typeof rpcContract>();
  return async (id: string): Promise<Annotation> => {
    if (!known.has(id)) put((await rpc.call("get", { ids: [id] })).annotations);
    const annotation = known.get(id);
    if (!annotation) throw new Error("This annotation is gone.");
    return annotation;
  };
}

function useLoadReplies() {
  const rpc = useRpc<typeof rpcContract>();
  return useCallback(() => {
    rpc.call("getReplies", {}).then(
      ({ replies }) => {
        quickReplies = replies;
        changed();
      },
      (error: unknown) => showErrorToast({ error, fallbackMessage: "Could not load the quick replies" }),
    );
  }, [rpc]);
}

/** Finds out whether Side chat runs, and follows the user turning it on and off. */
function useSideChatPlugin() {
  const sdk = useSdk();
  useEffect(() => {
    const load = () =>
      sdk.plugins.list().then(
        ({ plugins }) => {
          sideChat = plugins.some(({ id, status }) => id === SIDE_CHAT && status === "running");
          changed();
        },
        (error: unknown) => showErrorToast({ error, fallbackMessage: "Could not check for the Side chat plugin" }),
      );
    void load();
    return sdk.subscribe({
      event: "system:changed",
      callback: ({ changes }) => {
        if (changes.includes("plugins-changed")) void load();
      },
    });
  }, [sdk]);
}

export const sideChatRuns = () => sideChat;
export const useSideChatRuns = () => useSyncExternalStore(subscribe, sideChatRuns);

/** Loads what every window needs, and follows edits made in other windows. */
export function useSync() {
  useSideChatPlugin();
  const rpc = useRpc<typeof rpcContract>();
  const loadReplies = useLoadReplies();
  useEffect(loadReplies, [loadReplies]);
  useRealtime("replies-changed", loadReplies);
  useRealtime("annotations-changed", (payload) => {
    const { id } = payload as { id: string };
    if (known.has(id)) void rpc.call("get", { ids: [id] }).then(({ annotations }) => put(annotations), () => {});
  });
}

/** Asks for the quick replies again if they could not be loaded when bb started. */
export function useMissingReplies() {
  const loadReplies = useLoadReplies();
  useEffect(() => {
    if (!quickReplies) loadReplies();
  }, [loadReplies]);
}

/** The same for everyone, icons included: bb draws those outside the plugin's context. */
export const useQuickReplies = () => useSyncExternalStore(subscribe, () => quickReplies);

/** Resolves to whether it worked. */
export function useSaveReplies() {
  const rpc = useRpc<typeof rpcContract>();
  return async (replies: QuickReply[]): Promise<boolean> => {
    try {
      await rpc.call("saveReplies", { replies });
    } catch (error) {
      showErrorToast({ error, fallbackMessage: "Could not save the quick replies" });
      return false;
    }
    quickReplies = replies;
    changed();
    return true;
  };
}

const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** The annotation a button was pressed for: the one already on the passage, or a new one. */
export function annotationFor(
  id: string | null,
  passage: Passage | null,
  context: Context | null,
  region: string,
  source: Source,
): Annotation {
  const existing = id ? known.get(id) : undefined;
  return existing ?? {
    id: newId(), ...(passage ?? { quote: "", occurrence: 0 }), context, region, source, reply: null, comment: "", images: [],
  };
}

export const showTooLong = () =>
  showErrorToast({ error: null, fallbackMessage: `Select less text: one annotation can hold ${MAX_QUOTE.toLocaleString("en")} characters.` });

/** Passages that are being saved: a second press on one would make a second annotation. */
const saving = new Set<string>();

export function useChange() {
  const rpc = useRpc<typeof rpcContract>();
  return useMemo(
    () => ({
      /** Pressing the reply an annotation already has takes it back. */
      async reply(composer: PluginComposerApi, annotation: Annotation, pressed: QuickReply): Promise<boolean> {
        // bb's own selection menu can also invoke a reply on an existing comment.
        if (hasComment(annotation)) {
          showErrorToast({ error: null, fallbackMessage: "Delete the comment first to use a quick reply." });
          return false;
        }
        const reply = annotation.reply?.name === pressed.name ? null : pressed;
        return this.save(composer, { ...annotation, reply });
      },
      /** Replace a quick reply in place only when the comment is saved. */
      comment(composer: PluginComposerApi, annotation: Annotation, comment: string, images: Annotation["images"]) {
        return this.save(composer, { ...annotation, reply: null, comment, images });
      },
      /**
       * Stores the annotation and then shows it as a pill, so a message is never sent with a pill that has
       * nothing behind it. One that says nothing any more is removed. Resolves to whether it worked.
       */
      async save(composer: PluginComposerApi, annotation: Annotation): Promise<boolean> {
        if (!annotation.reply && !hasComment(annotation)) {
          detach(composer, annotation.id);
          return true;
        }
        const { id, source, region, quote, occurrence } = annotation;
        // A screenshot has no passage, only itself.
        const passage = JSON.stringify([composer.key, source, region, quote || id, occurrence]);
        if (saving.has(passage)) return false;
        saving.add(passage);
        try {
          const editing = isAttached(composer, id);
          await rpc.call("save", annotation);
          put([annotation]);
          // Not when the user has removed the pill in the meantime.
          if (!editing || isAttached(composer, id)) attach(composer, annotation);
          return true;
        } catch (error) {
          showErrorToast({ error, fallbackMessage: "Could not save the annotation" });
          return false;
        } finally {
          saving.delete(passage);
        }
      },
      remove: (composer: PluginComposerApi, annotation: Annotation) => detach(composer, annotation.id),
      /** Sends all that is in the message box, like Enter there. If bb refuses, it all stays in the box. */
      async send(composer: PluginComposerApi) {
        try {
          // bb decides whether a message box has something to send when it draws it, and the pill is new.
          await new Promise(requestAnimationFrame);
          await composer.submit();
        } catch (error) {
          showErrorToast({ error, fallbackMessage: "Could not send the message" });
        }
      },
    }),
    [rpc],
  );
}

export const markOf = ({ id, region, source, quote, occurrence, context, reply, comment, images }: Annotation): Mark => ({
  id,
  region,
  quote,
  occurrence,
  color: reply?.color ?? COMMENT_COLOR,
  reply: reply?.name ?? null,
  comment,
  images,
  ...(source.kind === "file" && source.lines && { line: { number: source.lines[0], before: context?.before.replace(/^…/, "") ?? "" } }),
});
