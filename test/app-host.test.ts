// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { Surface } from "../lib/app-host";
import { PAGE_REGION } from "../lib/page";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const { registerSurface, regionFor, regionOf, rootsOf, storedRegion, surfaceOf } = await import("../lib/app-host");
vi.stubGlobal("CSS", { escape: (text: string) => text });

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo();
});
/** A composer whose marker is the element with this id. */
function composer(key: string) {
  const composer = { key, scope: { kind: "thread", threadId: key } } as Surface["composer"];
  const tabs = { open: true, selectedKey: null, tabs: [] };
  cleanup.push(registerSurface({ marker: document.getElementById(key)!, composer, panel: {} as Surface["panel"], navigate: {} as Surface["navigate"], tabs }));
  return composer;
}
const file = (id: string) =>
  `<div data-file-preview-scroll-container><span aria-label="Copy file path">docs/plan.md</span><div data-markdown-preview><p id="${id}">Ship it</p></div></div>`;

it("finds what bb shows, and leaves Browser pages to their own annotator", () => {
  document.body.innerHTML = `<div data-timeline-row-id="m1"><p>text</p></div><i id="one"></i>`;
  const one = composer("one");
  expect(rootsOf(regionFor(one, "message m1"))).toHaveLength(1);
  expect(rootsOf(regionFor(one, "message m2"))).toEqual([]);
  expect(rootsOf(regionFor(one, PAGE_REGION))).toEqual([]);
  // A message is only in one place, whichever message box asks for it.
  expect(rootsOf("message m1")).toHaveLength(1);
});

it("keeps the same file in two threads apart", () => {
  document.body.innerHTML = ["one", "two"].map((id) => `<main>${file(`text-${id}`)}<i id="${id}"></i></main>`).join("");
  const [one, two] = [composer("one"), composer("two")];
  const [first, second] = ["text-one", "text-two"].map((id) => regionOf(document.getElementById(id)!)!);
  expect(first!.key).toBe(regionFor(one, "file docs/plan.md"));
  expect(second!.key).toBe(regionFor(two, "file docs/plan.md"));
  expect(storedRegion(first!.key)).toBe(storedRegion(second!.key));
  expect(rootsOf(first!.key)).toEqual([first!.root]);
  expect(rootsOf(second!.key)).toEqual([second!.root]);
});

it("does not give a file to the side chat next to it", () => {
  document.body.innerHTML = `
    <main><i id="thread"></i></main>
    <aside data-panel-id="thread-detail-secondary-panel">
      <div data-split-pane-id="a">${file("text")}</div>
      <div data-split-pane-id="b"><p id="reply">Hi</p><i id="side"></i></div>
    </aside>`;
  composer("side");
  composer("thread");
  expect(surfaceOf(document.getElementById("text")!)!.composer.key).toBe("thread");
  expect(surfaceOf(document.getElementById("reply")!)!.composer.key).toBe("side");
});
