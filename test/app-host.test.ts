// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { Surface } from "../lib/app-host";
import { PAGE_REGION } from "../lib/page";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const { registerSurface, regionFor, regionOf, openDiff, rootsOf, storedRegion, surfaceOf } = await import("../lib/app-host");
vi.stubGlobal("CSS", { escape: (text: string) => text });

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo();
});
/** A composer whose marker is the element with this id. */
function composer(key: string, tab?: string) {
  const composer = { key, scope: { kind: "thread", threadId: key } } as Surface["composer"];
  const tabs = { open: true, selectedKey: tab ?? null, tabs: tab ? [{ key: tab, title: tab, detail: { kind: "plugin" } }] : [] } as unknown as Surface["tabs"];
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

it("looks for a file in a long diff, of which bb renders only a part", () => {
  const files = (...paths: string[]) => paths.map((path) => `<div data-index="0"><i aria-label="Copy path for ${path}"></i><button aria-label="Expand ${path}"></button></div>`).join("");
  const chat = `<div style="overflow-y: auto"><i aria-label="Copy path for a.ts"></i></div>`;
  document.body.innerHTML = `${chat}<div id="list" style="overflow-y: auto"><div>${files("a.ts", "b.ts")}</div></div>`;
  const list = document.getElementById("list")!;
  Object.defineProperty(list, "clientHeight", { value: 100 });
  Object.defineProperty(list, "scrollHeight", { value: 250 });
  list.scrollTo = (({ top }: ScrollToOptions) => (list.scrollTop = Math.min(top!, 150))) as typeof list.scrollTo;
  const steps = [1, 2, 3].map(() => (openDiff("c.ts"), list.scrollTop));
  expect(steps).toEqual([100, 150, 0]);
  list.firstElementChild!.innerHTML = files("c.ts");
  const expand = vi.spyOn(list.querySelector("button")!, "click");
  openDiff("c.ts");
  expect([expand.mock.calls.length, list.scrollTop]).toEqual([1, 0]);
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

it("tells the texts of a plugin's tab apart, even the same ones", () => {
  const message = (id: string) => `<div data-markdown-preview><p id="${id}">Yes</p></div>`;
  document.body.innerHTML = `
    <main><i id="thread"></i></main>
    <aside data-panel-id="thread-detail-secondary-panel"><p id="title">Lunch</p>${message("first")}${message("second")}</aside>`;
  const thread = composer("thread", "Buzz");
  const [first, second] = ["first", "second"].map((id) => regionOf(document.getElementById(id)!)!);
  // The first one keeps the address it had when it was the only one.
  expect(first!.key).toBe(regionFor(thread, "tab Buzz"));
  expect(second!.key).not.toBe(first!.key);
  for (const [id, region] of [["first", first!], ["second", second!]] as const) {
    expect(region.lines).toBe(true);
    expect(rootsOf(region.key)).toEqual([document.getElementById(id)!.parentElement]);
  }
  expect(regionOf(document.getElementById("title")!)).toBeNull();
  document.getElementById("second")!.parentElement!.remove();
  expect(rootsOf(second!.key)).toEqual([]);
});
