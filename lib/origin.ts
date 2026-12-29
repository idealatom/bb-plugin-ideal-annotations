// Going back to where an annotation is from: opens its thread, file, page or
// tab when it is not on screen, and shows the passage the way it was marked.
import { useMemo } from "react";
import { experimental_showErrorToast as showErrorToast, useSdk, type ExperimentalPanelTab } from "@get-bb/plugin-sdk/app";
import type { Annotator } from "./annotator";
import { openDiff, regionFor, scrollChatUp, scrollTo, type Surface } from "./app-host";
import { pages, showExpression } from "./page";
import { SIDE_CHAT, type Annotation } from "./schema";
import { threadOf } from "./side-chat";
import { markOf } from "./store";
import type { Mark } from "./types";

const LOOK_STEP = 150;
/** Long threads and web pages take a while to load. */
const LOOK_FOR = 10_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const showsPage = ({ detail }: ExperimentalPanelTab, url: string) => detail.kind === "browser" && detail.url.split("#")[0] === url;

/** What to mark for an annotation. A message is only in one place; anything else opens next to this composer, which an archived thread lacks. */
export const originMark = (surface: Surface | null, annotation: Annotation): Mark => ({
  ...markOf(annotation),
  region: annotation.source.kind === "message" || !surface ? annotation.region : regionFor(surface.composer, annotation.region),
});

export function useOrigin() {
  const sdk = useSdk();
  return useMemo(() => {
    /** bb shows a file of the machine with its full path, and one of the workspace or of the thread's own folder without. */
    async function fileTarget(threadId: string | null, environmentId: string, path: string) {
      if (path.startsWith("/")) {
        const { hostId } = await sdk.environments.get({ environmentId });
        return { kind: "host" as const, hostId, path };
      }
      const stored = threadId ? (await sdk.threads.storageFiles({ threadId, query: path })).files : [];
      return threadId && stored.some((file) => file.path === path)
        ? { kind: "thread-storage" as const, threadId, path }
        : { kind: "workspace" as const, environmentId, path };
    }

    /** Brings the place on screen. What is in it can take longer to load; the result, if any, helps with that. */
    async function open({ composer, navigate, panel }: Surface, { source, region }: Annotation, stop: AbortSignal): Promise<(() => void) | void> {
      const select = (matches: (tab: ExperimentalPanelTab) => boolean) => {
        const tab = panel.getTabs().tabs.find(matches);
        return !!tab && panel.selectTab(tab.key);
      };
      switch (source.kind) {
        case "message": {
          const message = region.slice("message ".length);
          const threadId = message.split(":", 1)[0]!;
          // A side chat is a thread in a tab.
          const isSideChat = ({ detail }: ExperimentalPanelTab) =>
            detail.kind === "plugin" && detail.pluginId === SIDE_CHAT && (detail.params as { threadId?: string } | null)?.threadId === threadId;
          // A pill always comes after the message it is from.
          if (select(isSideChat)) return () => scrollChatUp(threadId);
          const { items } = await sdk.threads.conversationOutline({ threadId, role: "assistant" });
          stop.throwIfAborted();
          const item = items.find(({ id }) => id === message);
          if (!item) throw new Error("This message is no longer in the thread.");
          return navigate.toThread(threadId, { messageSeq: item.messageSeq });
        }
        case "file": {
          const { path, lines } = source;
          const environmentId = "environmentId" in composer.scope ? composer.scope.environmentId : null;
          if (!environmentId) {
            if (select(({ detail }) => detail.kind === "file" && detail.path === path)) return;
            throw new Error(`Open ${path} first.`);
          }
          const target = await fileTarget(threadOf(composer), environmentId, path);
          stop.throwIfAborted();
          if (!navigate.experimental_openFilePreview({ target, location: null })) throw new Error(`bb cannot open ${path}.`);
          if (!lines) return;
          // bb scrolls only when the line changes, and the user can have scrolled away from this one.
          await wait(LOOK_STEP);
          stop.throwIfAborted();
          navigate.experimental_openFilePreview({ target, location: { kind: "line", line: lines[0], column: null } });
          return;
        }
        case "diff":
        case "tab": {
          const title = source.kind === "diff" ? source.tab : source.title;
          if (!select((tab) => tab.title === title)) throw new Error(`The tab "${title}" is closed.`);
          return source.kind === "diff" ? () => openDiff(source.path) : undefined;
        }
        case "page":
        case "screenshot":
          if (!select((tab) => showsPage(tab, source.url)) && !navigate.openUrl(source.url)) throw new Error(`bb cannot open ${source.url}.`);
      }
    }

    /** Looks for something until it is there, or for as long as it makes sense to. */
    async function until<Found>(stop: AbortSignal, look: () => Promise<Found> | Found, load?: (() => void) | void): Promise<Found | null> {
      for (const end = Date.now() + LOOK_FOR; Date.now() < end; await wait(LOOK_STEP)) {
        stop.throwIfAborted();
        const found = await look();
        if (found) return found;
        load?.();
      }
      return null;
    }

    /** Resolves to the passage, or to null when it is on a web page, or was not found; then the user knows why. */
    return async (annotator: Annotator, surface: Surface, annotation: Annotation, stop: AbortSignal): Promise<Range | null> => {
      try {
        const { source } = annotation;
        stop.throwIfAborted();
        if (source.kind === "page" || source.kind === "screenshot") {
          const { url } = source;
          const area = (source.kind === "screenshot" && source.area) || null;
          const show = showExpression({ url, area, mark: markOf(annotation) });
          await open(surface, annotation, stop);
          const look = async () => (await Promise.all([...pages].map((page) => page.evaluate(show).catch(() => false)))).includes(true);
          // The user can have set web pages to open in another browser.
          if (!(await until(stop, look)) && surface.panel.getTabs().tabs.some((tab) => showsPage(tab, url))) {
            throw new Error("This passage was not found on the page.");
          }
          return null;
        }
        const mark = originMark(surface, annotation);
        const look = () => {
          const range = annotator.reveal(mark);
          return range && range.getClientRects().length > 0 ? range : null;
        };
        const range = look() ?? (await until(stop, look, await open(surface, annotation, stop)));
        if (!range) throw new Error("This passage was not found.");
        scrollTo(range);
        return range;
      } catch (error) {
        if (stop.aborted) return null;
        annotator.reveal(null);
        showErrorToast({ error, fallbackMessage: "Could not show where this is from" });
        return null;
      }
    };
  }, [sdk]);
}
