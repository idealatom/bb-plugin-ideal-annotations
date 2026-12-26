// Annotations known to this window, and the two ways to change them.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  experimental_showErrorToast as showErrorToast,
  useRealtime,
  useRpc,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../contract";
import { attach, detach } from "./draft";
import { COMMENT_COLOR, type QuickReply } from "./replies";
import { hasComment, type Annotation, type Source } from "./schema";
import type { Context, Mark, Passage } from "./types";

const known = new Map<string, Annotation>();
/** Null until loaded. */
let quickReplies: QuickReply[] | null = null;
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function put(annotations: Annotation[]) {
  for (const annotation of annotations) known.set(annotation.id, annotation);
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

/** Loads the quick replies, and follows edits made in other windows. */
export function useSync() {
  const rpc = useRpc<typeof rpcContract>();
  const loadReplies = useCallback(() => {
    rpc.call("getReplies", {}).then(
      ({ replies }) => {
        quickReplies = replies;
        changed();
      },
      (error: unknown) => showErrorToast({ error, fallbackMessage: "Could not load the quick replies" }),
    );
  }, [rpc]);
  useEffect(loadReplies, [loadReplies]);
  useRealtime("replies-changed", loadReplies);
  useRealtime("annotations-changed", (payload) => {
    const { id } = payload as { id: string };
    if (known.has(id)) void rpc.call("get", { ids: [id] }).then(({ annotations }) => put(annotations), () => {});
  });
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

export function useChange() {
  const rpc = useRpc<typeof rpcContract>();
  return useMemo(
    () => ({
      /** Pressing the reply an annotation already has takes it back. */
      reply(composer: PluginComposerApi, annotation: Annotation, pressed: QuickReply) {
        const reply = annotation.reply?.name === pressed.name ? null : pressed;
        this.save(composer, { ...annotation, reply });
      },
      /** Stores the annotation and shows it as a pill; one that says nothing any more is removed. */
      save(composer: PluginComposerApi, annotation: Annotation) {
        if (!annotation.reply && !hasComment(annotation)) return detach(composer, annotation.id);
        put([annotation]);
        attach(composer, annotation);
        rpc.call("save", annotation).catch((error: unknown) => {
          detach(composer, annotation.id);
          showErrorToast({ error, fallbackMessage: "Could not save the annotation" });
        });
      },
      remove: (composer: PluginComposerApi, annotation: Annotation) => detach(composer, annotation.id),
    }),
    [rpc],
  );
}

export const markOf = ({ id, region, quote, occurrence, reply, comment, images }: Annotation): Mark => ({
  id,
  region,
  quote,
  occurrence,
  color: reply?.color ?? COMMENT_COLOR,
  reply: reply?.name ?? null,
  comment,
  images,
});
