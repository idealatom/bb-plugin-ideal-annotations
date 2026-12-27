// Images in comments. They are uploaded as attachments of the project, like
// images in the message box, so bb brings them to the agent on any machine.
import { useMemo } from "react";
import { useSdk, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import type { Area, Image, ShownImage } from "./types";

type Sdk = ReturnType<typeof useSdk>;

const PREVIEW_HEIGHT = 128;
const CAPTURE_QUALITY = 0.92;

export const imagesIn = (files: Iterable<File>) => [...files].filter(({ type }) => type.startsWith("image/"));

const keyOf = ({ projectId, path }: Image) => `${projectId}/${path}`;

/** URLs of the images this window used last; each one keeps its image in memory. */
const urls = new Map<string, Promise<string>>();
const MAX_URLS = 40;

function remember(key: string, url: Promise<string>) {
  urls.delete(key);
  urls.set(key, url);
  if (urls.size <= MAX_URLS) return;
  const [oldest, unused] = urls.entries().next().value!;
  urls.delete(oldest);
  void unused.then(URL.revokeObjectURL, () => {});
}

/** Copies of images in another project, by that project and their path. One that failed is made again. */
const copies = new Map<string, Promise<unknown>>();

/** Blob URLs outlive the plugin unless explicitly revoked when its window overlay unmounts. */
export function releaseImages() {
  for (const url of urls.values()) void url.then(URL.revokeObjectURL, () => {});
  urls.clear();
  copies.clear();
}

async function draw(bitmap: ImageBitmap, width: number, height: number, area?: Area) {
  const { x, y, width: from, height: tall } = area ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  canvas.getContext("2d")!.drawImage(bitmap, x, y, from, tall, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/jpeg", quality: CAPTURE_QUALITY });
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function imagesOf(sdk: Sdk) {
  const images = {
    async upload({ scope }: PluginComposerApi, file: File): Promise<Image> {
      if (!scope.projectId) throw new Error("Choose a project before adding an image.");
      const { path, name } = await sdk.projects.attachments.upload({ projectId: scope.projectId, clientFile: file });
      const image = { projectId: scope.projectId, path, name };
      remember(keyOf(image), Promise.resolve(URL.createObjectURL(file)));
      return image;
    },

    /** A message can only use attachments of its own project, and a new thread's project can change after an image was added. */
    async bring({ scope }: PluginComposerApi, images: Image[]) {
      const { projectId } = scope;
      if (!projectId) return;
      const copyOf = (image: Image) => {
        const key = keyOf({ ...image, projectId });
        const known = copies.get(key);
        if (known) return known;
        const copy = sdk.projects.attachments.copy({ projectId, sourceProjectId: image.projectId, paths: [image.path] });
        copies.set(key, copy);
        copy.catch(() => copies.delete(key));
        return copy;
      };
      await Promise.all(images.filter((image) => image.projectId !== projectId).map(copyOf));
    },

    /** An address to show the image from, in this window. */
    url(image: Image): Promise<string> {
      const key = keyOf(image);
      const known = urls.get(key);
      if (known) {
        remember(key, known);
        return known;
      }
      const loading = sdk.projects.attachments
        .read({ projectId: image.projectId, path: image.path })
        .then(({ bytes, mimeType }) => URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType })));
      remember(key, loading);
      loading.catch(() => urls.delete(key));
      return loading;
    },

    /** The image with a small copy of it, for a page that cannot load the image itself. */
    async shown(image: Image): Promise<ShownImage> {
      const blob = await (await fetch(await images.url(image))).blob();
      const bitmap = await createImageBitmap(blob);
      const scale = Math.min(1, PREVIEW_HEIGHT / bitmap.height);
      return { image, preview: await dataUrl(await draw(bitmap, bitmap.width * scale, bitmap.height * scale)) };
    },

    /** A picture of part of a Browser tab. `viewport` is the page's width in the units of `area`. */
    async capture(tab: { threadId: string; tabId: string }, area: Area, viewport: number): Promise<File> {
      const { base64, mimeType, width } = await sdk.experimental_desktopBrowsers.captureTab(await locate(sdk, tab));
      const scale = width / viewport;
      const part = { x: area.x * scale, y: area.y * scale, width: area.width * scale, height: area.height * scale };
      const whole = new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))], { type: mimeType });
      const picture = await draw(await createImageBitmap(whole), part.width, part.height, part);
      return new File([picture], "screenshot.jpg", { type: "image/jpeg" });
    },
  };
  return images;
}

/**
 * The desktop window that has the tab: bb tells a tab's component its id, but not where it is. A thread that
 * is open in two windows has the same tab in both, each with a page of its own. So every window has to answer.
 */
async function locate(sdk: Sdk, { threadId, tabId }: { threadId: string; tabId: string }) {
  const browsers = sdk.experimental_desktopBrowsers;
  const onMachine = async ({ id: hostId }: { id: string }) => {
    const { instances } = await browsers.listInstances({ hostId });
    const windows = await Promise.all(
      instances.map(async ({ instanceId, generation }) => {
        const { tabs } = await browsers.listTabs({ hostId, instanceId, generation, threadId });
        return tabs.some((tab) => tab.tabId === tabId) ? [{ hostId, instanceId, generation, threadId, tabId }] : [];
      }),
    );
    return windows.flat();
  };
  const machines = (await sdk.hosts.list()).filter(({ status }) => status === "connected");
  const found = (await Promise.all(machines.map(onMachine))).flat();
  if (found.length === 1) return found[0]!;
  throw new Error(
    found.length === 0
      ? "bb could not find this Browser tab."
      : "This thread is open in more than one bb window. Close it in the others to take a screenshot.",
  );
}

export function useImages() {
  const sdk = useSdk();
  return useMemo(() => imagesOf(sdk), [sdk]);
}
export type Images = ReturnType<typeof useImages>;
