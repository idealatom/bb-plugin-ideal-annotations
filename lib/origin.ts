// Going back to where an annotation is from: opens its thread, file, page or
// tab when it is not on screen, and shows the passage the way it was marked.
import { useMemo } from "react";
import { experimental_showErrorToast as showErrorToast, useSdk, type ExperimentalPanelTab } from "@get-bb/plugin-sdk/app";
import type { Annotator } from "./annotator";
import { openDiff, regionFor, scrollChatUp, scrollTo, type Surface } from "./app-host";
import type { Annotation } from "./schema";
import { threadOf } from "./side-chat";
import { markOf, showOnPage } from "./store";

const LOOK_STEP = 150;
/** Long threads and web pages take a while to load. */
const LOOK_FOR = 10_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isPage = ({ source }: Annotation) => source.kind === "page" || source.kind === "screenshot";
const showsPage = ({ detail }: ExperimentalPanelTab, url: string) => detail.kind === "browser" && detail.url.split("#")[0] === url;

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
    async function open({ composer, navigate, panel }: Surface, { source, region }: Annotation): Promise<(() => void) | void> {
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
            detail.kind === "plugin" && (detail.params as { threadId?: string } | null)?.threadId === threadId;
          // A pill always comes after the message it is from.
          if (select(isSideChat)) return () => scrollChatUp(threadId);
          const { items } = await sdk.threads.conversationOutline({ threadId, role: "assistant" });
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
          navigate.experimental_openFilePreview({ target, location: null });
          if (!lines) return;
          // bb scrolls only when the line changes, and the user can have scrolled away from this one.
          await wait(LOOK_STEP);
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
          if (!select((tab) => showsPage(tab, source.url))) navigate.openUrl(source.url);
      }
    }

    /** Looks for something until it is there, or for as long as it makes sense to. */
    async function until<Found>(look: () => Found | null, load?: (() => void) | void): Promise<Found | null> {
      for (const end = Date.now() + LOOK_FOR; Date.now() < end; await wait(LOOK_STEP)) {
        const found = look();
        if (found) return found;
        load?.();
      }
      return null;
    }

    /** Resolves to the passage, or to null when it is on a web page or was not found; then the user knows why. */
    return async (annotator: Annotator, surface: Surface, annotation: Annotation): Promise<Range | null> => {
      try {
        const { source } = annotation;
        if (isPage(annotation)) {
          const page = showOnPage(annotation);
          await open(surface, annotation);
          const shown = await until(page.isShown);
          page.stop();
          // The user can have set web pages to open in another browser.
          if (!shown && surface.panel.getTabs().tabs.some((tab) => showsPage(tab, (source as { url: string }).url))) {
            throw new Error("This passage is no longer on the page.");
          }
          return null;
        }
        // A message is only in one place; anything else opens next to this composer.
        const region = source.kind === "message" ? annotation.region : regionFor(surface.composer, annotation.region);
        const mark = { ...markOf(annotation), region };
        const look = () => {
          const range = annotator.reveal(mark);
          return range && range.getClientRects().length > 0 ? range : null;
        };
        let range = look();
        if (!range) {
          range = await until(look, await open(surface, annotation));
        }
        if (!range) throw new Error("This passage is no longer there.");
        scrollTo(range);
        return range;
      } catch (error) {
        annotator.reveal(null);
        showErrorToast({ error, fallbackMessage: "Could not show where this is from" });
        return null;
      }
    };
  }, [sdk]);
}
