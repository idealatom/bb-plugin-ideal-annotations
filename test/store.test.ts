// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_REPLIES } from "../lib/replies";
import type { Annotation } from "../lib/schema";
import { fakeComposer, useIn } from "./sdk";

// jsdom has no constructable sheets, and lib/pills.ts makes one when it loads.
vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
const rpc = vi.hoisted(() => ({ call: null as unknown as ReturnType<typeof vi.fn> }));
const showErrorToast = vi.hoisted(() => vi.fn());
const sdk = vi.hoisted(() => ({ plugins: { list: vi.fn() }, subscribe: vi.fn() }));
vi.mock("@get-bb/plugin-sdk/app", () => ({ experimental_showErrorToast: showErrorToast, useRpc: () => rpc, useSdk: () => sdk, useRealtime() {} }));
const { attachedIds, detach } = await import("../lib/draft");
const { markOf, sideChatRuns, useAnnotations, useChange, useFind, useSync } = await import("../lib/store");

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

it("replaces a quick reply in the same pill only after the comment is saved", async () => {
  const [change, composer, find] = [useIn(useChange), fakeComposer(), useIn(useFind)];
  const original = { ...annotation("replace"), reply: DEFAULT_REPLIES[0]!, comment: "" };
  await change.save(composer, original);
  const before = composer.draft;
  expect(before.mentions[0]).toMatchObject({ icon: "ideal-annotations/green-thumbs-up-browser" });

  rpc.call.mockRejectedValueOnce(new Error("offline"));
  expect(await change.comment(composer, original, "Needs work", [])).toBe(false);
  expect(composer.draft).toEqual(before);
  expect((await find(original.id)).reply).toEqual(DEFAULT_REPLIES[0]);

  const saving = change.comment(composer, original, "Needs work", []);
  expect(composer.draft).toEqual(before);
  expect(await saving).toBe(true);
  expect(rpc.call).toHaveBeenLastCalledWith("save", { ...original, reply: null, comment: "Needs work" });
  expect(attachedIds(composer)).toEqual([original.id]);
  expect(composer.draft.text).toBe(before.text);
  expect(composer.draft.mentions[0]).toMatchObject({ icon: "ideal-annotations/amber-comment-browser" });
  expect(markOf(await find(original.id))).toMatchObject({ reply: null, color: "amber", comment: "Needs work" });
});

it("also replaces the reply for an image-only comment", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  const original = { ...annotation("image"), reply: DEFAULT_REPLIES[0]!, comment: "" };
  const images = [{ projectId: "p", path: "example.png", name: "example.png" }];
  await change.save(composer, original);
  await change.comment(composer, original, "", images);
  expect(rpc.call).toHaveBeenLastCalledWith("save", { ...original, reply: null, images });
  expect(attachedIds(composer)).toEqual([original.id]);
});

it("protects text and image-only comments from quick replies in the host selection menu", async () => {
  const [change, composer, find] = [useIn(useChange), fakeComposer(), useIn(useFind)];
  for (const comment of [
    annotation("text"),
    { ...annotation("photo"), comment: "", images: [{ projectId: "p", path: "a.png", name: "a.png" }] },
  ]) {
    await change.save(composer, comment);
    const before = composer.draft;
    rpc.call.mockClear();
    expect(await change.reply(composer, comment, DEFAULT_REPLIES[0]!)).toBe(false);
    expect(rpc.call).not.toHaveBeenCalled();
    expect(composer.draft).toEqual(before);
    expect(await find(comment.id)).toEqual(comment);
  }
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

it("sends the message box once bb has drawn the new pill, and keeps the pill when bb refuses", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  // bb looks at what it drew last: before the next frame the box is still empty for it.
  let drawn: string[] = [];
  const submit = vi.fn(async () => {
    if (!drawn.length) throw new Error("Type a message first.");
  });
  Object.assign(composer, { submit });
  await change.comment(composer, { ...annotation("1"), comment: "" }, "Why?", []);
  requestAnimationFrame(() => (drawn = attachedIds(composer)));
  await change.send(composer);
  expect(submit).toHaveBeenCalledOnce();
  expect(showErrorToast).not.toHaveBeenCalled();

  submit.mockRejectedValueOnce(new Error("This composer isn't on screen."));
  await change.send(composer);
  expect(showErrorToast).toHaveBeenCalledOnce();
  expect(attachedIds(composer)).toEqual(["1"]);
});

it("takes a second press on a passage for the first one, but not the same words on another page", async () => {
  const [change, composer] = [useIn(useChange), fakeComposer()];
  const pressed = [annotation("1"), annotation("2"), annotation("3", "https://b.dev/")].map((each) => change.save(composer, each));
  expect(await Promise.all(pressed)).toEqual([true, false, true]);
  expect(attachedIds(composer)).toEqual(["1", "3"]);
});

it("evicts old previews but keeps the annotations of open drafts", async ({ onTestFinished }) => {
  rpc.call.mockImplementation(async (_, { ids }) => ({ annotations: ids.map((id: string) => annotation(id)) }));
  const find = useIn(useFind);
  const draft = await find("draft");
  const root = createRoot(document.createElement("div"));
  function Draft() {
    useAnnotations(["draft"]);
    return null;
  }
  act(() => root.render(createElement(Draft)));
  onTestFinished(() => act(() => root.unmount()));
  await act(async () => {
    const first = await find("sent");
    for (let i = 0; i < 100; i++) await find(`preview-${i}`);
    expect(await find("draft")).toBe(draft);
    expect(await find("sent")).not.toBe(first);
  });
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
