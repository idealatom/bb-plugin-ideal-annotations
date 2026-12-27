// The comment form and the area picker inside a page of bb's Browser: bb's own
// form cannot be drawn over a page. Plain DOM without innerHTML, which pages may
// forbid. Both functions are sent as text, like `createAnnotator`: they use only
// their arguments and page globals.
import type { Area, Image, ShownImage, Theme } from "./types";

export type PageCardHost = {
  layer: ShadowRoot;
  theme: Theme;
  /** The attach button's icon. */
  imageIcon: string[];
  maxImages: number;
  /** Uploads a file; null when that failed, which bb has told the user. */
  upload(file: File): Promise<ShownImage | null>;
  preview(image: Image): Promise<ShownImage | null>;
};

/** `send`: send the message right away too. */
export type PageComment = { text: string; images: Image[]; send: boolean };

export type PageCardOptions = {
  /** Where the form goes: under this, or over it. */
  anchor: (width: number) => { left: number; top: number; bottom: number } | null;
  text: string;
  images: Image[];
  /** What the comment is about, when that is a part of the page: it cannot be removed. */
  screenshot: ShownImage | null;
  saved: boolean;
  /** Resolves to whether it was saved; the form stays open until then. */
  onSave(comment: PageComment): Promise<boolean>;
  onDelete(): void;
  onClose(): void;
};

export function createPageCard({ layer, theme, imageIcon, maxImages, upload, preview }: PageCardHost) {
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    .card {
      position: fixed; width: min(360px, calc(100vw - 16px)); box-sizing: border-box; pointer-events: auto;
      background: ${theme.surface}; color: ${theme.text}; border: 1px solid ${theme.border}; border-radius: 10px;
      box-shadow: 0 8px 28px rgb(0 0 0 / 0.28); font: 14px/1.45 system-ui, sans-serif;
    }
    .card[hidden] { display: none }
    .images { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 12px 0 }
    .images:empty { display: none }
    .image { position: relative; min-width: 40px; height: 64px; border-radius: 6px; background: ${theme.hover}; outline: 1px solid ${theme.border} }
    .image span { display: block; max-width: 160px; padding: 8px 24px 8px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: ${theme.muted}; font-size: 12px }
    .image canvas { display: block; height: 64px; max-width: 200px; object-fit: cover; border-radius: 6px }
    .card .image button {
      position: absolute; top: 3px; right: 3px; margin: 0; padding: 0; width: 18px; height: 18px; text-align: center;
      font: 14px/17px system-ui, sans-serif; border-radius: 9px; background: ${theme.surface}; color: ${theme.text};
    }
    .card textarea {
      all: unset; display: block; box-sizing: border-box; width: 100%; min-height: 42px; max-height: 180px;
      padding: 10px 12px; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; field-sizing: content;
    }
    .card textarea::placeholder { color: ${theme.muted} }
    .row { display: flex; gap: 4px; padding: 6px; border-top: 1px solid ${theme.border} }
    .card button { all: unset; box-sizing: border-box; padding: 4px 10px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 500 }
    .card button:hover { background: ${theme.hover} }
    .card button:focus-visible { outline: 2px solid ${theme.muted} }
    .card button.attach { padding: 5px 6px; color: ${theme.muted} }
    .card svg { display: block; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round }
    .card button.delete { color: ${theme.muted} }
    .card button.cancel { margin-left: auto }
    .card button.send { box-shadow: inset 0 0 0 1px ${theme.border} }
    .card button.submit { background: ${theme.text}; color: ${theme.surface} }
    .card button[aria-disabled="true"] { opacity: 0.5; cursor: default }
    .card button[hidden] { display: none }
  `);
  layer.adoptedStyleSheets = [...layer.adoptedStyleSheets, styles];

  let options: PageCardOptions | null = null;
  let images: { image: Image | null; element: HTMLElement }[] = [];
  let saving = false;

  const card = document.createElement("section");
  card.className = "card";
  card.hidden = true;
  const list = document.createElement("div");
  list.className = "images";
  const field = document.createElement("textarea");
  field.placeholder = "Add a comment";
  field.maxLength = 10000;
  field.setAttribute("aria-label", "Comment");
  const row = document.createElement("div");
  row.className = "row";
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.multiple = true;
  picker.hidden = true;

  const addButton = (parent: Element, className: string, label: string, run: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", (event) => {
      if (event.isTrusted) run();
    });
    parent.append(button);
    return button;
  };
  const attach = addButton(row, "attach", "", () => picker.click());
  attach.title = "Attach images";
  attach.setAttribute("aria-label", attach.title);
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  for (const d of imageIcon) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    icon.append(path);
  }
  attach.append(icon);
  const remove = addButton(row, "delete", "Delete", () => {
    options?.onDelete();
    close();
  });
  addButton(row, "cancel", "Cancel", close);
  const send = addButton(row, "send", "Send", () => void save(true));
  const submit = addButton(row, "submit", "Add", () => void save(false));
  card.append(list, field, row, picker);
  layer.append(card);

  const canSave = () => !saving && images.every(({ image }) => image) && (field.value.trim() !== "" || images.length > 0);
  function update() {
    for (const button of [send, submit]) button.setAttribute("aria-disabled", String(!canSave()));
    // What is typed while the comment is being saved would be lost.
    field.readOnly = saving;
    place();
  }
  async function save(send: boolean) {
    const current = options;
    if (!current || !canSave()) return;
    saving = true;
    update();
    const saved = await current.onSave({ text: field.value.trim(), images: images.map(({ image }) => image!), send });
    if (options !== current) return;
    saving = false;
    if (saved) close();
    else update();
  }

  /** Shows an image, or room for it until it is there. One the comment already has stays in it without a picture too. */
  async function addImage(load: () => Promise<ShownImage | null>, { known = null, fixed = false }: { known?: Image | null; fixed?: boolean } = {}) {
    if (images.length >= maxImages) return;
    const element = document.createElement("div");
    element.className = "image";
    const entry: (typeof images)[number] = { image: known, element };
    const drop = () => {
      if (saving) return;
      images = images.filter((other) => other !== entry);
      element.remove();
      update();
    };
    images.push(entry);
    list.append(element);
    update();
    const shown = await load();
    if (shown) {
      entry.image = shown.image;
      const canvas = document.createElement("canvas");
      // Pages may forbid data URLs, but not a bitmap made from bytes.
      const bytes = Uint8Array.from(atob(shown.preview.split(",")[1]!), (character) => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes]));
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
      element.append(canvas);
    } else if (known) {
      const name = document.createElement("span");
      name.textContent = known.name;
      element.append(name);
    } else return drop();
    if (!fixed) addButton(element, "", "×", drop).setAttribute("aria-label", "Remove image");
    update();
  }
  function addFiles(files: Iterable<File>) {
    const found = saving ? [] : [...files].filter(({ type }) => type.startsWith("image/"));
    for (const file of found) void addImage(() => upload(file));
    return found.length > 0;
  }

  // The page's own shortcuts must not fire while a comment is typed.
  for (const type of ["keydown", "keyup", "keypress", "paste"] as const) {
    card.addEventListener(type, (event) => event.stopPropagation());
  }
  field.addEventListener("input", update);
  field.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    if (event.key === "Escape") close();
    else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void save(!options?.saved && (event.ctrlKey || event.metaKey));
    }
  });
  field.addEventListener("paste", (event) => {
    if (event.isTrusted && addFiles(event.clipboardData?.files ?? [])) event.preventDefault();
  });
  // Dropped anywhere else, a file would replace the page.
  card.addEventListener("dragover", (event) => event.preventDefault());
  card.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.isTrusted) addFiles(event.dataTransfer?.files ?? []);
  });
  picker.addEventListener("change", () => {
    addFiles(picker.files ?? []);
    picker.value = "";
  });

  function place() {
    const at = options?.anchor(card.offsetWidth);
    if (!at) return;
    // Without the page's scrollbars, which are drawn over everything.
    const { clientWidth: right, clientHeight: bottom } = layer.host;
    const below = at.bottom + 6 + card.offsetHeight <= bottom;
    const top = below ? at.bottom + 6 : at.top - card.offsetHeight - 6;
    card.style.top = `${Math.max(8, Math.min(top, bottom - card.offsetHeight - 8))}px`;
    card.style.left = `${Math.max(8, Math.min(at.left, right - card.offsetWidth - 8))}px`;
  }
  function close() {
    const closed = options;
    options = null;
    saving = false;
    card.hidden = true;
    images = [];
    list.replaceChildren();
    closed?.onClose();
  }

  const stop = new AbortController();
  document.addEventListener("scroll", place, { capture: true, passive: true, signal: stop.signal });
  window.addEventListener("resize", place, { signal: stop.signal });

  return {
    open(next: PageCardOptions) {
      close();
      options = next;
      field.value = next.text;
      remove.hidden = !next.saved;
      send.hidden = next.saved;
      submit.textContent = next.saved ? "Save" : "Add";
      card.hidden = false;
      const { screenshot } = next;
      if (screenshot) void addImage(async () => screenshot, { fixed: true });
      for (const image of next.images) void addImage(() => preview(image), { known: image });
      update();
      field.focus({ preventScroll: true });
    },
    dispose: () => stop.abort(),
  };
}

/** Lets the user drag out an area of the page; `done` gets null when they give up. Returns a way to stop it. */
export function pickArea(layer: ShadowRoot, color: string, done: (area: Area | null) => void): () => void {
  const SMALLEST = 8;
  const sheet = document.createElement("div");
  sheet.style.cssText = "position:fixed;inset:0;overflow:hidden;pointer-events:auto;touch-action:none;cursor:crosshair";
  const frame = document.createElement("div");
  // The shadow dims everything outside the frame, which at first is the whole page.
  frame.style.cssText = `position:absolute;box-sizing:border-box;border:2px solid rgb(${color});box-shadow:0 0 0 300vmax rgb(0 0 0 / 0.35)`;
  sheet.append(frame);
  const stop = new AbortController();
  let start: { x: number; y: number } | null = null;

  const areaTo = ({ clientX, clientY }: PointerEvent): Area => {
    const [x, y] = [Math.max(0, Math.min(clientX, innerWidth)), Math.max(0, Math.min(clientY, innerHeight))];
    const from = start ?? { x, y };
    return { x: Math.min(x, from.x), y: Math.min(y, from.y), width: Math.abs(x - from.x), height: Math.abs(y - from.y) };
  };
  const draw = ({ x, y, width, height }: Area) =>
    Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  const nothing = { x: -10, y: -10, width: 0, height: 0 };
  const finish = (area: Area | null) => {
    stop.abort();
    sheet.remove();
    done(area);
  };

  sheet.addEventListener("pointerdown", (event) => {
    if (!event.isTrusted || event.button !== 0) return;
    event.preventDefault();
    sheet.setPointerCapture(event.pointerId);
    start = { x: event.clientX, y: event.clientY };
  });
  sheet.addEventListener("pointermove", (event) => {
    if (start) draw(areaTo(event));
  });
  sheet.addEventListener("pointerup", (event) => {
    if (!start) return;
    const area = areaTo(event);
    if (area.width >= SMALLEST && area.height >= SMALLEST) return finish(area);
    start = null;
    draw(nothing);
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    },
    { capture: true, signal: stop.signal },
  );
  draw(nothing);
  layer.append(sheet);
  return () => finish(null);
}
