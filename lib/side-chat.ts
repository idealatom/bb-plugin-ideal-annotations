// Asking a side chat about a passage. bb only offers its side chat on messages,
// so for files and web pages the server starts one and adds its tab to the
// thread's side panel (server.ts); this shows that tab.
import {
  experimental_showErrorToast as showErrorToast,
  useRpc,
  type ExperimentalPanelController,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../contract";
import type { Excerpt } from "./schema";

const WAIT_STEP = 100;
const WAIT_STEPS = 100;

/** The thread a side chat would branch off; the New thread screen has none yet. */
export const threadOf = ({ scope }: PluginComposerApi): string | null => (scope.kind === "thread" ? scope.threadId : null);

/** Selects the side chat's tab once the panel has it. */
async function showTab(panel: ExperimentalPanelController, sideChat: string) {
  for (let step = 0; step < WAIT_STEPS; step++) {
    const tab = panel.getTabs().tabs.find(({ detail }) => {
      const params = detail.kind === "plugin" ? (detail.params as { threadId?: string } | null) : null;
      return params?.threadId === sideChat;
    });
    if (tab && panel.selectTab(tab.key)) return;
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP));
  }
  throw new Error("The side chat was started, but its tab did not open.");
}

export function useSideChat() {
  const rpc = useRpc<typeof rpcContract>();
  return async (panel: ExperimentalPanelController, sourceThreadId: string, { quote, context, source }: Excerpt) => {
    try {
      const { threadId } = await rpc.call("startSideChat", { sourceThreadId, excerpt: { quote, context, source } });
      await showTab(panel, threadId);
    } catch (error) {
      showErrorToast({ error, fallbackMessage: "Could not start a side chat" });
    }
  };
}
