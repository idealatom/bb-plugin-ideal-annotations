// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeComposer, useIn } from "./sdk";

const sdk = vi.hoisted(() => ({
  hosts: { list: async () => [{ id: "mac", status: "connected" }, { id: "old", status: "disconnected" }] },
  projects: { attachments: { copy: null as unknown as ReturnType<typeof vi.fn>, read: vi.fn() } },
  experimental_desktopBrowsers: {
    listInstances: async () => ({ instances: [{ instanceId: "a", generation: "1" }, { instanceId: "b", generation: "1" }] }),
    listTabs: null as unknown as ReturnType<typeof vi.fn>,
    captureTab: null as unknown as ReturnType<typeof vi.fn>,
  },
}));
vi.mock("@get-bb/plugin-sdk/app", () => ({ useSdk: () => sdk }));
const { releaseImages, useImages } = await import("../lib/images");

const image = (path: string) => ({ projectId: "other", path, name: path });
beforeEach(() => {
  sdk.projects.attachments.copy = vi.fn(async () => {});
  sdk.experimental_desktopBrowsers.captureTab = vi.fn(async () => Promise.reject(new Error("captured")));
});
afterEach(() => {
  releaseImages();
  vi.unstubAllGlobals();
});

it("revokes preview URLs when the overlay goes away, even if the read was pending", async () => {
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL: () => "blob:preview", revokeObjectURL });
  sdk.projects.attachments.read.mockResolvedValue({ bytes: [1], mimeType: "image/png" });
  const images = useIn(useImages);
  const pending = images.url(image("a"));
  releaseImages();
  await pending;
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  expect(images.url(image("a"))).not.toBe(pending);
});

it("copies an image to another project once, and again when that failed", async () => {
  const [images, composer, { copy }] = [useIn(useImages), fakeComposer(), sdk.projects.attachments];
  await Promise.all([images.bring(composer, [image("a")]), images.bring(composer, [image("a")])]);
  await images.bring(composer, [image("a"), { ...image("c"), projectId: "p" }]);
  expect(copy).toHaveBeenCalledTimes(1);
  copy.mockRejectedValue(new Error("offline"));
  for (let attempt = 0; attempt < 2; attempt++) await expect(images.bring(composer, [image("b")])).rejects.toThrow("offline");
  copy.mockResolvedValue(undefined);
  await images.bring(composer, [image("b")]);
  expect(copy).toHaveBeenCalledTimes(4);
});

it("takes a picture of a tab only when it is sure which window it is in", async () => {
  const [images, browsers] = [useIn(useImages), sdk.experimental_desktopBrowsers];
  const capture = () => images.capture({ threadId: "t", tabId: "tab" }, { x: 0, y: 0, width: 9, height: 9 }, 100);
  const here = { tabs: [{ tabId: "tab" }] };
  browsers.listTabs = vi.fn(async ({ instanceId }) => (instanceId === "a" ? here : { tabs: [] }));
  await expect(capture()).rejects.toThrow("captured");
  expect(browsers.captureTab.mock.calls[0]![0]).toMatchObject({ hostId: "mac", instanceId: "a", tabId: "tab" });
  browsers.listTabs.mockResolvedValue(here);
  await expect(capture()).rejects.toThrow("more than one bb window");
  browsers.listTabs.mockResolvedValueOnce(here).mockRejectedValueOnce(new Error("busy"));
  await expect(capture()).rejects.toThrow("busy");
  expect(browsers.captureTab).toHaveBeenCalledTimes(1);
});
