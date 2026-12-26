// What the plugin's hooks get from bb, for tests that run them.
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ComposerDraft, PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { vi } from "vitest";

/** The value of a hook. */
export function useIn<Value>(hook: () => Value): Value {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let value: Value;
  const Hook = () => ((value = hook()), null);
  act(() => createRoot(document.createElement("div")).render(<Hook />));
  return value!;
}

/** A message box that holds text and pills, like bb's. */
export function fakeComposer(key = "t", projectId = "p") {
  let draft: ComposerDraft = { text: "", mentions: [] };
  const composer = {
    key,
    scope: { kind: "thread", threadId: key, projectId },
    get draft() {
      return draft;
    },
    replace: (next: (draft: ComposerDraft) => ComposerDraft) => void (draft = next(draft)),
    insert(parts: (string | ComposerDraft["mentions"][number])[]) {
      for (const part of parts) {
        const [from, text] = [draft.text.length, typeof part === "string" ? part : part.label];
        const mentions = typeof part === "string" ? draft.mentions : [...draft.mentions, { ...part, from, to: from + text.length }];
        draft = { ...draft, text: draft.text + text, mentions };
      }
    },
  };
  return composer as unknown as PluginComposerApi;
}
