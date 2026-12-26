// Images in comments. They are uploaded as attachments of the project, like
// images in the message box, so bb brings them to the agent on any machine.
import { useMemo } from "react";
import { useSdk, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import type { Area, Image, ShownImage } from "./types";

type Sdk = ReturnType<typeof useSdk>;

const PREVIEW_HEIGHT = 128;
const CAPTURE_QUALITY = 0.92;

export const imagesIn = (files: Iterable<File>) => [...files].filter(({ type }) => type.startsWith("image/"));

/** URLs of the images this window has loaded or uploaded. */
const urls = new Map<string, Promise<string>>();
/** Images copied to another project already, by that project and their path. */
const copied = new Set<string>();
const keyOf = ({ projectId, path }: Image) => `${projectId}/${path}`;

async function draw(source: Blob, width: number, height: number, area?: Area) {
  const bitmap = await createImageBitmap(source);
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
      urls.set(keyOf(image), Promise.resolve(URL.createObjectURL(file)));
      return image;
    },

    /** A message can only use attachments of its own project, and a new thread's project can change after an image was added. */
    async bring({ scope }: PluginComposerApi, images: Image[]) {
      const { projectId } = scope;
      if (!projectId) return;
      for (const image of images) {
        const key = keyOf({ ...image, projectId });
        if (image.projectId === projectId || copied.has(key)) continue;
        copied.add(key);
        await sdk.projects.attachments.copy({ projectId, sourceProjectId: image.projectId, paths: [image.path] });
      }
    },

    /** An address to show the image from, in this window. */
    url(image: Image): Promise<string> {
      const key = keyOf(image);
      const known = urls.get(key);
      if (known) return known;
      const loading = sdk.projects.attachments
        .read({ projectId: image.projectId, path: image.path })
        .then(({ bytes, mimeType }) => URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType })));
      urls.set(key, loading);
      loading.catch(() => urls.delete(key));
      return loading;
    },

    /** The image with a small copy of it, for a page that cannot load the image itself. */
    async shown(image: Image): Promise<ShownImage> {
      const blob = await (await fetch(await images.url(image))).blob();
      const { width, height } = await createImageBitmap(blob);
      const scale = Math.min(1, PREVIEW_HEIGHT / height);
      return { image, preview: await dataUrl(await draw(blob, width * scale, height * scale)) };
    },

    /** A picture of part of a Browser tab. `viewport` is the page's width in the units of `area`. */
    async capture(tab: { threadId: string; tabId: string }, area: Area, viewport: number): Promise<File> {
      const { base64, mimeType, width } = await sdk.experimental_desktopBrowsers.captureTab(await locate(sdk, tab));
      const scale = width / viewport;
      const part = { x: area.x * scale, y: area.y * scale, width: area.width * scale, height: area.height * scale };
      const whole = new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))], { type: mimeType });
      return new File([await draw(whole, part.width, part.height, part)], "screenshot.jpg", { type: "image/jpeg" });
    },
  };
  return images;
}

/** The desktop window that has the tab: bb tells a tab's component its id, but not where it is. */
async function locate(sdk: Sdk, { threadId, tabId }: { threadId: string; tabId: string }) {
  const browsers = sdk.experimental_desktopBrowsers;
  const inWindow = async (window: { hostId: string; instanceId: string; generation: string }) => {
    const { tabs } = await browsers.listTabs({ ...window, threadId });
    if (!tabs.some((tab) => tab.tabId === tabId)) throw new Error("Not in this window");
    return { ...window, threadId, tabId };
  };
  const onMachine = async ({ id: hostId }: { id: string }) => {
    const { instances } = await browsers.listInstances({ hostId });
    return Promise.any(instances.map(({ instanceId, generation }) => inWindow({ hostId, instanceId, generation })));
  };
  return Promise.any((await sdk.hosts.list()).map(onMachine)).catch(() => {
    throw new Error("bb could not find this Browser tab.");
  });
}

export function useImages() {
  const sdk = useSdk();
  return useMemo(() => imagesOf(sdk), [sdk]);
}
export type Images = ReturnType<typeof useImages>;
