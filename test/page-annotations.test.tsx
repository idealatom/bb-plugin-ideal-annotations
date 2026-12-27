// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { disposeExpression, installedExpression } from "../lib/page";
import { fakeComposer } from "./sdk";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const theme = vi.hoisted(() => ({ mode: "dark", name: "bb" }));
const box = vi.hoisted(() => ({ composer: null as unknown }));
const rpc = vi.hoisted(() => ({ call: async () => ({ replies: [], annotations: [] }) }));
vi.mock("@get-bb/plugin-sdk/app", () => ({
  experimental_showErrorToast: vi.fn(),
  experimental_useAppPanel: () => ({}),
  experimental_useCodeTheme: () => theme,
  useComposer: () => box.composer,
  useRpc: () => rpc,
  useSdk: () => ({}),
}));
vi.mock("@/components/ui/button", () => ({ Button: (props: object) => <button {...(props as { type: "button" })} /> }));
const { PageAnnotations } = await import("../components/PageAnnotations");

/** A page that answers like the script in it would, and remembers what it was sent. */
function fakePage() {
  const sent: string[] = [];
  const page = {
    installed: false,
    sent,
    async evaluate(expression: string) {
      if (expression === installedExpression) return page.installed;
      sent.push(expression === disposeExpression ? "dispose" : expression.startsWith("(") ? "install" : "update");
      if (sent.at(-1) === "install") return (page.installed = true);
      if (sent.at(-1) === "dispose") page.installed = false;
      return page.installed;
    },
    tell: (_: unknown) => {},
    onMessage(listener: (data: unknown) => void) {
      page.tell = listener;
      return () => {};
    },
  };
  return page;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  box.composer = fakeComposer();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("installs the annotator in a page once, and sends it only what has changed", async () => {
  const page = fakePage();
  const root = createRoot(document.createElement("div"));
  const render = (url: string) =>
    act(async () => root.render(<PageAnnotations threadId="t" tabId="b" url={url} isCompactViewport={false} experimental_page={page} />));
  const wait = () => act(() => vi.advanceTimersByTimeAsync(5000));
  await render("https://a.dev/");
  await wait();
  expect(page.sent).toEqual(["install", "update"]);
  // The page reloaded.
  page.installed = false;
  await wait();
  expect(page.sent).toEqual(["install", "update", "install", "update"]);
  await act(async () => root.unmount());
  await wait();
  expect(page.sent.slice(4)).toEqual(["dispose"]);
});

it("sends the message only for a comment that asks for it", async () => {
  const [page, composer, submit] = [fakePage(), fakeComposer(), vi.fn(async () => {})];
  box.composer = Object.assign(composer, { submit });
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(<PageAnnotations threadId="t" tabId="b" url="https://a.dev/" isCompactViewport={false} experimental_page={page} />),
  );
  const comment = async (quote: string, send: boolean) => {
    page.tell({
      id: null, passage: { quote, occurrence: 0 }, context: null, page: { url: "https://a.dev/", title: "A" }, request: 1,
      action: { kind: "comment", text: "Why?", images: [], send },
    });
    await act(() => vi.advanceTimersByTimeAsync(100));
  };
  await comment("one", false);
  expect(composer.draft.mentions).toHaveLength(1);
  expect(submit).not.toHaveBeenCalled();
  await comment("two", true);
  expect(composer.draft.mentions).toHaveLength(2);
  expect(submit).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});
