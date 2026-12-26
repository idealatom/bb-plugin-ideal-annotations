// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import type { Annotation } from "../lib/schema";
import { fakeComposer, useIn } from "./sdk";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const rpc = vi.hoisted(() => ({ call: null as unknown as ReturnType<typeof vi.fn> }));
const showErrorToast = vi.hoisted(() => vi.fn());
const sdk = vi.hoisted(() => ({ plugins: { list: vi.fn() }, subscribe: vi.fn() }));
vi.mock("@get-bb/plugin-sdk/app", () => ({ experimental_showErrorToast: showErrorToast, useRpc: () => rpc, useSdk: () => sdk, useRealtime() {} }));
const { attachedIds, detach } = await import("../lib/draft");
const { sideChatRuns, useChange, useSync } = await import("../lib/store");

const annotation = (id: string, url = "https://a.dev/"): Annotation => ({
  id, quote: "Buy", occurrence: 0, region: "page", source: { kind: "page", url, title: "Shop" },
  context: null, reply: null, comment: "Why?", images: [],
});
beforeEach(() => {
  rpc.call = vi.fn(async () => ({ saved: true }));
  showErrorToast.mockClear();
});

it("shows a pill only when the annotation is saved, and changes nothing when that fails", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  const saving = change.save(composer, annotation("1"));
  expect(attachedIds(composer)).toEqual([]);
  expect(await saving).toBe(true);
  expect(attachedIds(composer)).toEqual(["1"]);
  rpc.call.mockRejectedValue(new Error("offline"));
  const before = composer.draft;
  expect(await change.save(composer, { ...annotation("1"), comment: "Never mind" })).toBe(false);
  expect(await change.save(composer, annotation("2"))).toBe(false);
  expect(composer.draft).toEqual(before);
  expect(showErrorToast).toHaveBeenCalledTimes(2);
});

it("can save a passage again after its message box was gone", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  const replace = vi.spyOn(composer, "replace").mockImplementation(() => {
    throw new Error("closed");
  });
  expect(await change.save(composer, annotation("1"))).toBe(false);
  expect(showErrorToast).toHaveBeenCalledOnce();
  replace.mockRestore();
  expect(await change.save(composer, annotation("1"))).toBe(true);
});

it("does not bring back a pill that was removed while its change was being saved", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  await change.save(composer, annotation("1"));
  const saving = change.save(composer, { ...annotation("1"), comment: "More" });
  detach(composer, "1");
  await saving;
  expect(attachedIds(composer)).toEqual([]);
});

it("takes a second press on a passage for the first one, but not the same words on another page", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  const pressed = [annotation("1"), annotation("2"), annotation("3", "https://b.dev/")].map((each) => change.save(composer, each));
  expect(await Promise.all(pressed)).toEqual([true, false, true]);
  expect(attachedIds(composer)).toEqual(["1", "3"]);
});

it("offers a side chat only while bb's Side chat plugin runs", async () => {
  rpc.call.mockResolvedValue({ replies: [] });
  const status = (status: string) => sdk.plugins.list.mockResolvedValue({ plugins: [{ id: "notes", status: "running" }, { id: "side-chat", status }] });
  status("disabled");
  useIn(useSync);
  await vi.waitFor(() => expect(sdk.plugins.list).toHaveBeenCalledTimes(1));
  expect(sideChatRuns()).toBe(false);
  const { event, callback } = sdk.subscribe.mock.calls[0]![0];
  expect(event).toBe("system:changed");
  status("running");
  callback({ changes: ["config-changed"] });
  expect(sdk.plugins.list).toHaveBeenCalledTimes(1);
  callback({ changes: ["plugins-changed"] });
  await vi.waitFor(() => expect(sideChatRuns()).toBe(true));
  status("disabled");
  callback({ changes: ["plugins-changed"] });
  await vi.waitFor(() => expect(sideChatRuns()).toBe(false));
});
