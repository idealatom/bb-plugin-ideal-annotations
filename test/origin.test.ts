// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import type { Annotator } from "../lib/annotator";
import type { Surface } from "../lib/app-host";
import type { Annotation } from "../lib/schema";
import type { Mark } from "../lib/types";
import { useIn } from "./sdk";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const showErrorToast = vi.hoisted(() => vi.fn());
const sdk = vi.hoisted(() => ({
  environments: { get: async () => ({ hostId: "mac" }) },
  threads: {
    conversationOutline: async () => ({ items: [{ id: "t:assistant:7", messageSeq: 7 }] }),
    storageFiles: async () => ({ files: [{ path: "report.md", name: "report.md" }] }),
  },
}));
vi.mock("@get-bb/plugin-sdk/app", () => ({ experimental_showErrorToast: showErrorToast, useSdk: () => sdk }));
vi.stubGlobal("CSS", { escape: (text: string) => text });
const { useOrigin } = await import("../lib/origin");
const { pages } = await import("../lib/page");

const navigate = { toThread: vi.fn(), openUrl: vi.fn(() => true), experimental_openFilePreview: vi.fn((_: { target: object; location: object | null }) => true) };
const selectTab = vi.fn(() => true);
const surface = (...tabs: { title: string; detail: object }[]) =>
  ({
    composer: { key: "k", scope: { kind: "thread", threadId: "t", environmentId: "env" } },
    navigate,
    panel: { getTabs: () => ({ tabs: tabs.map((tab, key) => ({ ...tab, key: String(key) })) }), selectTab },
  }) as unknown as Surface;
const annotation = (source: Annotation["source"], region: string): Annotation => ({
  id: "1", quote: "Buy", occurrence: 0, region, source, context: null, reply: "Agree", comment: "", images: [],
});

/** Presses a pill; its passage comes on screen after a few looks, or never. */
async function press(annotation: Annotation, on: Surface, looks = 3, stop = new AbortController().signal) {
  const range = document.createRange();
  range.getClientRects = () => [{}] as unknown as DOMRectList;
  const reveal = vi.fn((_: Mark | null) => (--looks < 0 ? range : null));
  const found = useIn(useOrigin)({ reveal } as unknown as Annotator, on, annotation, stop);
  await vi.runAllTimersAsync();
  return { found: (await found) === range, reveal };
}
const opened = () => navigate.experimental_openFilePreview.mock.calls.map(([options]) => options);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

it("only scrolls when the passage is on screen", async () => {
  const { found, reveal } = await press(annotation({ kind: "file", path: "a.md" }, "file a.md"), surface(), 0);
  expect(found).toBe(true);
  // A file can be open next to two message boxes.
  expect(reveal.mock.calls[0]![0]).toMatchObject({ region: "k\nfile a.md" });
  expect(opened()).toEqual([]);
});

it("has bb load a message, and finds one of a side chat in its tab", async () => {
  const message = annotation({ kind: "message" }, "message t:assistant:7");
  expect((await press(message, surface())).found).toBe(true);
  expect(navigate.toThread).toHaveBeenCalledWith("t", { messageSeq: 7 });
  navigate.toThread.mockClear();
  await press(message, surface({ title: "Side chat", detail: { kind: "plugin", pluginId: "side-chat", params: { threadId: "t" } } }));
  expect(selectTab).toHaveBeenCalledWith("0");
  expect(navigate.toThread).not.toHaveBeenCalled();
  await press(annotation({ kind: "message" }, "message t:assistant:8"), surface());
  expect(showErrorToast.mock.calls[0]![0].error.message).toBe("This message is no longer in the thread.");
});

it("opens a file from where it is, at its line", async () => {
  await press(annotation({ kind: "file", path: "src/a.ts", lines: [40, 42] }, "file src/a.ts"), surface());
  const target = { kind: "workspace", environmentId: "env", path: "src/a.ts" };
  // Without the first one bb does not scroll back to a line it already went to.
  expect(opened()).toEqual([{ target, location: null }, { target, location: { kind: "line", line: 40, column: null } }]);
  navigate.experimental_openFilePreview.mockClear();
  await press(annotation({ kind: "file", path: "/etc/hosts" }, "file /etc/hosts"), surface());
  await press(annotation({ kind: "file", path: "report.md" }, "file report.md"), surface());
  expect(opened().map(({ target }) => target)).toEqual([
    { kind: "host", hostId: "mac", path: "/etc/hosts" },
    { kind: "thread-storage", threadId: "t", path: "report.md" },
  ]);
});

it("selects the tab of a web page, or opens the page, and waits until it shows the passage", async () => {
  const passage = annotation({ kind: "page", url: "https://a.dev/", title: "Shop" }, "page");
  const shop = surface({ title: "Shop", detail: { kind: "browser", url: "https://a.dev/#cart" } });
  let loading = 3;
  const page = { evaluate: vi.fn(async () => --loading < 0), onMessage: () => () => {} };
  pages.add({ evaluate: async () => { throw new Error("The tab is navigating"); }, onMessage: () => () => {} }).add(page);
  await press(passage, shop);
  expect(selectTab).toHaveBeenCalledTimes(1);
  expect(page.evaluate).toHaveBeenCalledTimes(4);
  await press(passage, surface());
  expect(navigate.openUrl).toHaveBeenCalledWith("https://a.dev/");
  expect(showErrorToast).not.toHaveBeenCalled();
  loading = Infinity;
  await press(passage, shop);
  expect(showErrorToast.mock.calls[0]![0].error.message).toBe("This passage was not found on the page.");
  pages.clear();
});

it("stops looking when the user presses something else", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 500);
  const { found, reveal } = await press(annotation({ kind: "file", path: "a.md" }, "file a.md"), surface(), Infinity, stop.signal);
  expect(found).toBe(false);
  expect(reveal.mock.calls.length).toBeLessThan(6);
  // Not even null, which would take away what the next press shows.
  expect(reveal).not.toHaveBeenCalledWith(null);
  expect(showErrorToast).not.toHaveBeenCalled();
});

it("says why it cannot show a passage", async () => {
  const { found, reveal } = await press(annotation({ kind: "file", path: "a.md" }, "file a.md"), surface(), Infinity);
  expect(found).toBe(false);
  expect(reveal).toHaveBeenLastCalledWith(null);
  await press(annotation({ kind: "tab", title: "Notes" }, "tab Notes"), surface());
  expect(showErrorToast.mock.calls.map(([{ error }]) => error.message)).toEqual([
    "This passage was not found.",
    'The tab "Notes" is closed.',
  ]);
  showErrorToast.mockClear();
  navigate.experimental_openFilePreview.mockReturnValueOnce(false);
  await press(annotation({ kind: "file", path: "a.md" }, "file a.md"), surface());
  expect(showErrorToast.mock.calls[0]![0].error.message).toBe("bb cannot open a.md.");
});
