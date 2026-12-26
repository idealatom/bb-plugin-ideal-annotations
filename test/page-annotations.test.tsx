// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { disposeExpression, installedExpression } from "../lib/page";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const theme = vi.hoisted(() => ({ mode: "dark", name: "bb" }));
const rpc = vi.hoisted(() => ({ call: async () => ({ replies: [], annotations: [] }) }));
vi.mock("@get-bb/plugin-sdk/app", () => ({
  experimental_showErrorToast: vi.fn(),
  experimental_useAppPanel: () => ({}),
  experimental_useCodeTheme: () => theme,
  useComposer: () => ({ key: "t", scope: { kind: "thread", threadId: "t" }, draft: { text: "", mentions: [] } }),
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
    onMessage: () => () => {},
  };
  return page;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
