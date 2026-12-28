// Where annotatable text is in bb's own window, and which composer it belongs
// to. bb has no API for the text of a reply or an open file, so this reads its
// DOM (seen on bb 0.52). If bb changes a marker below, the buttons stop
// appearing there and nothing else breaks.
import type { BbNavigate, ExperimentalPanelController, ExperimentalPanelTabs, PluginComposerApi } from "@get-bb/plugin-sdk/app";
import type { Source } from "./schema";
import { threadOf } from "./side-chat";
import { sideChatRuns } from "./store";
import type { Region } from "./types";

const ROW = "[data-timeline-row-id]";
const MARKDOWN = "[data-markdown-preview]";
const FILE = "[data-file-preview-scroll-container]";
const FILE_PATH = '[aria-label="Copy file path"]';
const DIFF = "[data-index]";
const DIFF_PATH_LABEL = "Copy path for ";
const DIFF_PATH = `[aria-label^="${DIFF_PATH_LABEL}"]`;
const EXPAND_DIFF_LABEL = "Expand ";
const CODE = "diffs-container";
const SIDE_PANEL = '[data-panel-id$="secondary-panel"]';
const PANE = "[data-split-pane-id]";

/** A composer on screen: the marker is an empty element rendered inside it. */
export type Surface = {
  marker: Element;
  composer: PluginComposerApi;
  panel: ExperimentalPanelController;
  tabs: ExperimentalPanelTabs;
  navigate: BbNavigate;
};
const surfaces = new Set<Surface>();

export function registerSurface(surface: Surface) {
  surfaces.add(surface);
  return () => void surfaces.delete(surface);
}

/** The element a node is in, seen from outside any shadow root. */
function outerElement(node: Node): Element | null {
  const root = node.getRootNode();
  if (root instanceof ShadowRoot) return root.host;
  return node instanceof Element ? node : node.parentElement;
}

/** The composer closest to a node: a side chat's text goes to the side chat, a pane's to that pane. */
export function surfaceOf(node: Node): Surface | null {
  const start = outerElement(node);
  // A side chat next to a file, in a split side panel, does not get what is about the file.
  const own = [...surfaces].filter(({ marker }) => !marker.closest(SIDE_PANEL) || marker.closest(PANE) === start?.closest(PANE));
  for (let element = start; element; element = element.parentElement) {
    for (const surface of own) if (element.contains(surface.marker)) return surface;
  }
  return null;
}

/** The same message or file can be on screen twice, so the key of a region says whose composer it goes to. */
export const regionFor = ({ key }: PluginComposerApi, region: string) => `${key}\n${region}`;
/** A region as it is stored: without the composer. */
export const storedRegion = (region: string) => region.slice(region.indexOf("\n") + 1);

/** `block` counts the Markdown blocks of a tab: a plugin can show many, such as the messages of a chat. */
type Place = { source: Source; container: Element; block?: number };

function placeOf(node: Node): Place | null {
  const element = outerElement(node);
  if (!element || element.closest("[contenteditable='true'], input, textarea")) return null;

  const row = element.closest(ROW);
  if (row) {
    const reply = row.getAttribute("data-timeline-row-id")!.includes(":assistant:") && element.closest(MARKDOWN);
    return reply ? { source: { kind: "message" }, container: row } : null;
  }
  const file = element.closest(FILE);
  const path = file && filePath(file);
  if (path) return { source: { kind: "file", path }, container: file };
  const diff = element.closest(DIFF);
  const diffed = diff && diffPath(diff);
  if (diffed) return { source: { kind: "diff", path: diffed, tab: selectedTab(diff)?.title ?? "" }, container: diff };

  const panel = element.closest(SIDE_PANEL);
  const tab = panel && selectedTab(panel);
  if (panel && (tab?.detail.kind === "file" || tab?.detail.kind === "plugin")) {
    const block = element.closest(MARKDOWN);
    return {
      source: { kind: "tab", title: tab.title },
      container: panel,
      block: block ? [...panel.querySelectorAll(MARKDOWN)].indexOf(block) : 0,
    };
  }
  return null;
}

/** The tab a side panel shows. */
function selectedTab(node: Node) {
  const tabs = surfaceOf(node)?.tabs;
  return tabs?.tabs.find(({ key }) => key === tabs.selectedKey);
}

/** bb pads paths with invisible direction marks. */
const filePath = (file: Element) => file.querySelector(FILE_PATH)?.textContent?.replace(/\u200e/g, "").trim();
const diffPath = (diff: Element) =>
  diff.querySelector(DIFF_PATH)?.getAttribute("aria-label")!.slice(DIFF_PATH_LABEL.length);

/** The tree that holds a container's text: source and diffs are drawn in a shadow root. */
function textRoot(container: Element, block = 0): Element | ShadowRoot | null {
  if (container.matches(ROW)) return container;
  const blocks = container.querySelectorAll(MARKDOWN);
  if (block > 0) return blocks[block] ?? null;
  return blocks[0] ?? container.querySelector(CODE)?.shadowRoot ?? container;
}

function regionKey({ source, container, block }: Place): string {
  switch (source.kind) {
    case "message":
      return `message ${container.getAttribute("data-timeline-row-id")}`;
    case "file":
    case "diff":
      return `${source.kind} ${source.path}`;
    default:
      return `tab${block ? `:${block}` : ""} ${(source as Extract<Source, { kind: "tab" }>).title}`;
  }
}

/** A chat table can be narrower than its wrapper. Follow the row through the empty space on its right. */
export function hoverNode(node: Node, { clientX, clientY }: MouseEvent): Node {
  if (!(node instanceof HTMLDivElement) || !node.closest(`${MARKDOWN}, [data-page-scroll-viewport]`)) return node;
  for (const table of node.querySelectorAll(`${ROW} ${MARKDOWN} table`)) {
    const box = table.getBoundingClientRect();
    if (clientY < box.top || clientY >= box.bottom) continue;
    // Probe just inside the visible edge, even in a horizontally scrolled table.
    const right = Math.min(box.right, table.parentElement!.getBoundingClientRect().right);
    if (clientX < right) continue;
    const row = document.elementFromPoint(right - 2, clientY)?.closest("tr");
    if (row && table.contains(row)) return row;
  }
  return node;
}

export function regionOf(node: Node): Region | null {
  const place = placeOf(node);
  if (!place) return null;
  const root = textRoot(place.container, place.block);
  if (!root?.contains(node)) return null;
  const surface = surfaceOf(node);
  if (!surface) return null;
  return {
    key: regionFor(surface.composer, regionKey(place)),
    root,
    lines: root instanceof Element && root.matches(`${ROW}, ${MARKDOWN}`),
    hostMenu: place.source.kind === "message",
    sideChat: sideChatRuns() && threadOf(surface.composer) !== null,
  };
}

/** A region without a composer is looked for everywhere. */
export function rootsOf(region: string): (Element | ShadowRoot)[] {
  const stored = storedRegion(region);
  const [address] = stored.split(" ", 1);
  const [kind, block] = address!.split(":");
  const name = stored.slice(address!.length + 1);
  const all = (selector: string) => [...document.querySelectorAll(selector)];
  const containers = {
    message: () => all(`[data-timeline-row-id="${CSS.escape(name)}"]`),
    file: () => all(FILE).filter((file) => filePath(file) === name),
    diff: () => all(DIFF).filter((diff) => diffPath(diff) === name),
    tab: () =>
      all(SIDE_PANEL).filter((panel) => selectedTab(panel)?.title === name),
    // A page in the Browser has its own annotator.
    page: () => [],
  }[kind as "message" | "file" | "diff" | "tab" | "page"]();
  const own = containers.filter((container) => {
    const surface = surfaceOf(container);
    return region === stored || (surface && regionFor(surface.composer, stored) === region);
  });
  return [...new Set(own.flatMap((container) => textRoot(container, Number(block ?? 0)) ?? []))];
}

/** Unfolds a file in the diff on screen, or scrolls on to look for it: bb renders only the files around the screen. */
export function openDiff(path: string) {
  const button = (label: string) => document.querySelector<HTMLElement>(`${DIFF} [aria-label="${CSS.escape(label + path)}"]`);
  const expand = button(EXPAND_DIFF_LABEL);
  if (expand) return expand.click();
  if (button(DIFF_PATH_LABEL)) return;
  // An edited file in a chat has the same header.
  let list = document.querySelector(`${DIFF} ${DIFF_PATH}`)?.parentElement;
  while (list && getComputedStyle(list).overflowY !== "auto") list = list.parentElement;
  if (!list) return;
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
  list.scrollTo({ top: atEnd ? 0 : list.scrollTop + list.clientHeight, behavior: "instant" });
}

/** Where a range was annotated, for the agent. */
export function sourceOf(range: Range): Source {
  const { source } = placeOf(range.startContainer)!;
  if (source.kind !== "file") return source;
  const lineOf = (node: Node) =>
    Number((node instanceof Element ? node : node.parentElement)?.closest("[data-line]")?.getAttribute("data-line"));
  const first = lineOf(range.startContainer);
  const last = lineOf(range.endContainer);
  return first && last ? { ...source, lines: [first, last] } : source;
}

/** The scrolling area of a chat. bb pins it to its end and undoes scrolls that follow no user input. */
function chatToScroll(element: Element | null) {
  const chat = element?.closest("[data-page-scroll-viewport]");
  chat?.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  return chat;
}

/** Scrolls a passage into view. */
export function scrollTo(range: Range) {
  const element = range.startContainer.parentElement;
  chatToScroll(element);
  element?.scrollIntoView({ block: "center", behavior: "instant" });
}

/** Scrolls a chat one screen up: bb loads only the messages around the screen. */
export function scrollChatUp(threadId: string) {
  const chat = chatToScroll(document.querySelector(`[data-timeline-row-id^="${CSS.escape(threadId)}:"]`));
  chat?.scrollBy({ top: -chat.clientHeight, behavior: "instant" });
}
