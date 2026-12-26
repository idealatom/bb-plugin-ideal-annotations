// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPageCard } from "../lib/page-card";
import { disposeExpression, installedExpression, installExpression, updateExpression } from "../lib/page";
import { COLORS } from "../lib/replies";
import type { ShownImage } from "../lib/types";

const theme = { surface: "#111", text: "#eee", muted: "#999", border: "#333", hover: "#222" };
const options = {
  colors: COLORS, comment: { icon: [], color: "amber" as const }, sideChat: { icon: [] }, maxQuote: 1000, imageIcon: [], maxImages: 3,
};
const mark = { id: "1", region: "page", quote: "Use Kafka", occurrence: 0, color: "red" as const, reply: "No", comment: "", images: [] };

// jsdom has no layout, constructable sheets, highlights or bitmaps.
beforeEach(() => {
  vi.stubGlobal("CSSStyleSheet", class { replaceSync() {} });
  vi.stubGlobal("Highlight", class { constructor(..._: Range[]) {} });
  vi.stubGlobal("CSS", { highlights: new Map() });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("DOMRect", class { constructor(public left = 0, public top = 0, public width = 0, public height = 0) {} });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 10, height: 10, close() {} }));
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage() {} })) as never;
  Object.defineProperty(document, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
  Object.defineProperty(ShadowRoot.prototype, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(() => vi.unstubAllGlobals());

// The annotator travels to Browser pages as text, so a reference to anything
// outside the functions that are sent would only fail there.
it("runs in a page with nothing but the page's own globals", () => {
  const evaluate = (expression: string) => new Function("bb", `return ${expression}`)({ postMessage() {} });
  document.body.innerHTML = "<p id=a>Use Kafka</p>";
  const before = document.documentElement.innerHTML;
  expect(evaluate(installedExpression)).toBe(false);
  expect(evaluate(updateExpression({ theme, replies: [], marks: [], sideChat: false }))).toBe(false);
  expect(evaluate(installExpression(options))).toBe(true);
  expect(evaluate(installedExpression)).toBe(true);
  expect(evaluate(updateExpression({ theme, replies: [], marks: [mark], sideChat: true }))).toBe(true);
  expect(document.querySelector("#a")!.hasAttribute("data-ideal-annotations-line")).toBe(true);
  // The colors follow bb's theme without a new install, which would close an open form.
  const layer = document.querySelector<HTMLElement>("ideal-annotations-layer")!;
  evaluate(updateExpression({ theme: { ...theme, surface: "#fff" }, replies: [], marks: [], sideChat: true }));
  expect(layer.isConnected && layer.style.getPropertyValue("--surface")).toBe("#fff");
  evaluate(disposeExpression);
  expect(document.documentElement.innerHTML).toBe(before);
});

it("waits for a page that has no body yet", () => {
  const install = new Function("bb", "document", "globalThis", `return ${installExpression(options)}`);
  expect(install({}, { body: null }, {})).toBe(false);
});

it("passes the state as data", () => {
  const states: string[] = [];
  const page = { __idealAnnotations: { update: (state: string) => (states.push(state), true) } };
  const state = { theme, sideChat: true, replies: [], marks: [{ ...mark, quote: '"`${x}`\n</script>' }] };
  expect(new Function("globalThis", `return ${updateExpression(state)}`)(page)).toBe(true);
  expect(JSON.parse(states[0]!)).toEqual(state);
});

it("keeps the images a comment has, and the screenshot it is about", async () => {
  const layer = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const image = (name: string) => ({ projectId: "p", path: name, name });
  const shown = (name: string): ShownImage => ({ image: image(name), preview: "data:image/jpeg;base64,AAAA" });
  const preview = vi.fn(async ({ name }: { name: string }) => (name === "gone" ? null : shown(name)));
  const card = createPageCard({ ...options, theme, layer, upload: async () => null, preview });
  const open = (images: string[], screenshot: ShownImage | null) =>
    card.open({ anchor: () => null, text: "", images: images.map(image), screenshot, saved: true, onSave: async () => true, onDelete() {}, onClose() {} });
  const pictures = () => [...layer.querySelectorAll(".image")];

  open(["gone", "b"], null);
  await vi.waitFor(() => expect(layer.querySelectorAll(".image button")).toHaveLength(2));
  expect(pictures()[0]!.textContent).toContain("gone");
  expect(layer.querySelector(".submit")!.getAttribute("aria-disabled")).toBe("false");

  open(["b"], shown("shot"));
  await vi.waitFor(() => expect(layer.querySelectorAll(".image canvas")).toHaveLength(2));
  expect(pictures()[0]!.querySelector("button")).toBeNull();
  expect(pictures()[1]!.querySelector("button")).not.toBeNull();

  preview.mockClear();
  open(["1", "2", "3", "4", "5"], null);
  expect(preview).toHaveBeenCalledTimes(3);
});
