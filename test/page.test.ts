// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPageCard } from "../lib/page-card";
import { disposeExpression, installedExpression, installExpression, showExpression, updateExpression } from "../lib/page";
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

it("shows where an annotation is from, once the page is the right one and has it", () => {
  const evaluate = (expression: string) => new Function("bb", `return ${expression}`)({ postMessage() {} });
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  vi.stubGlobal("scrollTo", scrolled);
  const url = location.href;
  const show = (origin: Partial<Parameters<typeof showExpression>[0]>) => evaluate(showExpression({ url, mark, area: null, ...origin }));
  document.body.innerHTML = "<p id=a>Loading</p>";
  expect(show({})).toBe(false);
  evaluate(installExpression(options));
  evaluate(updateExpression({ theme, replies: [], marks: [], sideChat: false }));
  expect(show({})).toBe(false);
  document.querySelector("#a")!.textContent = "Use Kafka";
  expect(show({ url: "https://a.dev/" })).toBe(false);
  expect(scrolled).not.toHaveBeenCalled();
  expect(show({})).toBe(true);
  expect(document.querySelector("#a")!.hasAttribute("data-ideal-annotations-line")).toBe(true);
  // A screenshot has an area instead of a quote.
  expect(show({ mark: { ...mark, quote: "" }, area: { x: 0, y: 900, width: 10, height: 10 } })).toBe(true);
  expect(scrolled).toHaveBeenCalledTimes(2);
  expect(document.querySelector("#a")!.hasAttribute("data-ideal-annotations-line")).toBe(false);
  evaluate(disposeExpression);
});

// bb drops a message that is not JSON without a word.
it("sends bb nothing that JSON cannot say", () => {
  vi.useFakeTimers();
  const roots: ShadowRoot[] = [];
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
    roots.push(attach.call(this, init));
    return roots.at(-1)!;
  });
  const postMessage = vi.fn();
  const evaluate = (expression: string) => new Function("bb", `return ${expression}`)({ postMessage });
  Range.prototype.getClientRects = () => [{ left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20 }] as unknown as DOMRectList;
  document.body.innerHTML = "<p id=a>Use Kafka</p>";
  // Only a browser makes trusted events.
  evaluate(installExpression(options).replace("trustedOnly: true", "trustedOnly: false"));
  evaluate(updateExpression({ theme, replies: [{ name: "Agree", color: "green", icon: [] }], marks: [], sideChat: false }));
  getSelection()!.selectAllChildren(document.querySelector("#a")!);
  document.dispatchEvent(new MouseEvent("pointerup", { clientX: 10, clientY: 10 }));
  vi.runAllTimers();
  roots.map((root) => root.querySelector<HTMLElement>(".bar button")).find(Boolean)!.click();
  expect(postMessage).toHaveBeenCalledTimes(1);
  const [message] = postMessage.mock.calls[0]!;
  expect(message).toMatchObject({ action: { kind: "reply", name: "Agree" }, passage: { quote: "Use Kafka" } });
  expect(message).toStrictEqual(JSON.parse(JSON.stringify(message)));
  evaluate(disposeExpression);
  vi.useRealTimers();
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

it("offers to send only a new comment", () => {
  const layer = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const card = createPageCard({ ...options, theme, layer, upload: async () => null, preview: async () => null });
  const send = layer.querySelector<HTMLElement>(".send")!;
  const open = (text: string, saved: boolean) =>
    card.open({ anchor: () => null, text, images: [], screenshot: null, saved, onSave: async () => true, onDelete() {}, onClose() {} });
  open("", false);
  expect([send.hidden, send.getAttribute("aria-disabled")]).toEqual([false, "true"]);
  open("Why?", true);
  expect(send.hidden).toBe(true);
  card.dispose();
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
