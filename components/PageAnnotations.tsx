import { useEffect, useMemo, useRef, useState } from "react";
import {
  experimental_showErrorToast as showErrorToast,
  experimental_useAppPanel as useAppPanel,
  experimental_useCodeTheme as useCodeTheme,
  useComposer,
  type ExperimentalPluginBrowserToolbarActionProps,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { attachedIds } from "@/lib/draft";
import { COMMENT_ICON, IMAGE_ICON, SCREENSHOT_ICON, SIDE_CHAT_ICON } from "@/lib/icons";
import { useImages } from "@/lib/images";
import { buttonOf, COLORS, COMMENT_COLOR } from "@/lib/replies";
import {
  answerExpression,
  disposeExpression,
  fileExpression,
  installedExpression,
  installExpression,
  PAGE_REGION,
  showExpression,
  toggleAreaExpression,
  updateExpression,
} from "@/lib/page";
import { MAX_IMAGES, MAX_QUOTE, pageMessageSchema, type PageRequest } from "@/lib/schema";
import { threadOf, useSideChat } from "@/lib/side-chat";
import { annotationFor, donePage, markOf, showTooLong, useAnnotations, useChange, useQuickReplies, useShownOnPage, useSideChatRuns } from "@/lib/store";
import type { ShownImage } from "@/lib/types";
import { PathIcon } from "./PathIcon";

/** bb reports no page loads, so the page is asked this often whether it still has the annotator (ms). */
const CHECK_INTERVAL = 1000;

const withoutHash = (url: string) => url.split("#")[0]!;

/** bb's current colors, spelled out: a page does not have bb's variables. */
function pageTheme() {
  const probe = document.createElement("span");
  document.body.append(probe);
  const color = (name: string) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  const theme = {
    surface: color("--popover"),
    text: color("--popover-foreground"),
    muted: color("--muted-foreground"),
    border: color("--border"),
    hover: color("--accent"),
  };
  probe.remove();
  return theme;
}

function usePageTheme() {
  const { mode, name } = useCodeTheme();
  const [theme, setTheme] = useState(pageTheme);
  useEffect(() => {
    // bb's own colors change with the next frame.
    const frame = requestAnimationFrame(() => setTheme(pageTheme()));
    return () => cancelAnimationFrame(frame);
  }, [mode, name]);
  return theme;
}

/** The screenshot button; also keeps the annotator running in this tab's page. */
export function PageAnnotations({ experimental_page: page, url, threadId, tabId }: ExperimentalPluginBrowserToolbarActionProps) {
  const composer = useComposer();
  const panel = useAppPanel();
  const askSideChat = useSideChat();
  const thread = threadOf(composer);
  const canAsk = useSideChatRuns() && thread !== null;
  const replies = useQuickReplies();
  const change = useChange();
  const images = useImages();
  const theme = usePageTheme();
  const [picking, setPicking] = useState(false);
  const attached = useAnnotations(attachedIds(composer));
  const marks = useMemo(
    () =>
      attached
        .filter(({ source }) => source.kind === "page" && source.url === withoutHash(url))
        .map(markOf),
    [attached, url],
  );

  /** Gets the page the image it asks for. */
  async function imageFor({ request, ask }: PageRequest): Promise<ShownImage> {
    if (ask.kind === "preview") return images.shown(ask.image);
    if (ask.kind === "capture") {
      return images.shown(await images.upload(composer, await images.capture({ threadId, tabId }, ask.area, ask.viewport)));
    }
    const { name, type, data } = (await page!.evaluate(fileExpression(request))) as { name: string; type: string; data: string };
    const blob = await (await fetch(data)).blob();
    return images.shown(await images.upload(composer, new File([blob], name, { type })));
  }
  const current = { composer, panel, askSideChat, thread, replies, change, imageFor };
  const latest = useRef(current);
  latest.current = current;

  useEffect(
    () =>
      page?.onMessage((data) => {
        const answer = (value: ShownImage | boolean | null) => {
          const { request } = data as { request?: number };
          if (request !== undefined) void page.evaluate(answerExpression(request, value)).catch(() => {});
        };
        const parsed = pageMessageSchema.safeParse(data);
        if (!parsed.success) {
          showErrorToast({ error: parsed.error, fallbackMessage: "This page cannot be annotated" });
          return answer(null);
        }
        const message = parsed.data;
        const { composer, panel, askSideChat, thread, replies, change, imageFor } = latest.current;
        if ("picking" in message) return setPicking(false);
        if ("tooLong" in message) return showTooLong();
        if ("ask" in message) {
          imageFor(message).then(answer, (error: unknown) => {
            showErrorToast({ error, fallbackMessage: "Could not add the image" });
            answer(null);
          });
          return;
        }
        const { id, passage, context, page: source, action } = message;
        const kind = passage ? "page" : "screenshot";
        const annotation = annotationFor(id, passage, context, PAGE_REGION, { kind, ...source });
        if (action.kind === "comment") void change.save(composer, { ...annotation, comment: action.text, images: action.images }).then(answer);
        else if (action.kind === "remove") change.remove(composer, annotation);
        else if (action.kind === "side-chat") {
          if (thread) void askSideChat(panel, thread, annotation);
        } else {
          const reply = replies?.find(({ name }) => name === action.name);
          if (reply) void change.reply(composer, annotation, reply);
        }
      }),
    [page],
  );

  const update = useMemo(
    () => updateExpression({ theme, replies: (replies ?? []).map(buttonOf), marks, sideChat: canAsk }),
    [theme, replies, marks, canAsk],
  );
  const shown = useShownOnPage();
  const wanted = useRef({ update, shown });
  wanted.current = { update, shown };
  const sync = useRef(async () => {});

  useEffect(() => {
    if (!page) return;
    let [running, stopped] = [false, false];
    /** The update the page has. */
    let sent = "";
    sync.current = async () => {
      if (running) return;
      running = true;
      try {
        if (!(await page.evaluate(installedExpression))) {
          sent = "";
          if (stopped) return;
          // A page that has just loaded has no picker.
          setPicking(false);
          const install = installExpression({
            colors: COLORS,
            comment: { icon: COMMENT_ICON, color: COMMENT_COLOR },
            sideChat: { icon: SIDE_CHAT_ICON },
            maxQuote: MAX_QUOTE,
            imageIcon: IMAGE_ICON,
            maxImages: MAX_IMAGES,
          });
          if (!(await page.evaluate(install))) return;
        }
        while (!stopped && sent !== wanted.current.update) {
          const next = wanted.current.update;
          if (!(await page.evaluate(next))) return;
          sent = next;
        }
        const { shown } = wanted.current;
        if (stopped || !shown || (shown.source.kind !== "page" && shown.source.kind !== "screenshot")) return;
        const { url } = shown.source;
        const area = shown.source.kind === "screenshot" ? (shown.source.area ?? null) : null;
        if (await page.evaluate(showExpression({ url, area, mark: markOf(shown) }))) donePage(shown);
      } catch {
        // The tab is navigating or gone; the next check tells which.
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void sync.current(), CHECK_INTERVAL);
    return () => {
      stopped = true;
      clearInterval(timer);
      sync.current = async () => {};
      void page.evaluate(disposeExpression).catch(() => {});
    };
  }, [page]);
  useEffect(() => void sync.current(), [page, url, update, shown]);

  if (!page) return null;
  const toggle = () => page.evaluate(toggleAreaExpression).then((on) => setPicking(on === true), () => {});
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7 text-muted-foreground"
      aria-label="Comment on a screenshot of an area"
      aria-pressed={picking}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === "Escape" && picking) void toggle();
      }}
    >
      <PathIcon paths={SCREENSHOT_ICON} className="size-4" />
    </Button>
  );
}
