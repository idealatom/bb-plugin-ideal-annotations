// bb's menu over selected text. Plugins can add to it in chats (app.tsx), but
// not in files, and cannot place it; bb has no API for that, so this restyles it
// (seen on bb 0.52).
import type { Annotator } from "./annotator";

const SELECTION_MENU = '[role="group"][aria-label="Selection actions"]';
const PLACE = "--ideal-annotations-menu";

/** The box that places the menu. It takes clicks even when the menu in it is hidden. */
const MENU_BOX = `[data-radix-popper-content-wrapper]:has(> ${SELECTION_MENU})`;

const hidden = new CSSStyleSheet();
hidden.replaceSync(`${MENU_BOX}, ${SELECTION_MENU} { visibility: hidden !important }`);
const placed = new CSSStyleSheet();
placed.replaceSync(`${MENU_BOX} { transform: var(${PLACE}) !important }`);

function use(sheet: CSSStyleSheet, on: boolean) {
  if (document.adoptedStyleSheets.includes(sheet) === on) return;
  const others = document.adoptedStyleSheets.filter((other) => other !== sheet);
  document.adoptedStyleSheets = on ? [...others, sheet] : others;
}

/** Over a file bb's menu only has "Add to chat", which the comment button does too, so one of the two is enough. */
export const showSelectionMenu = (shown: boolean) => use(hidden, !shown);

export const inSelectionMenu = (element: Element) => element.closest(SELECTION_MENU) !== null;

/**
 * Keeps the menu where the mouse finished the selection, like the plugin's own buttons, until the returned
 * function is called. bb puts it at the first selected line, which can be far away. bb has the same menu in
 * terminals and diffs, which `inChat` leaves out.
 */
export function keepSelectionMenuAtPointer(beside: Annotator["beside"], inChat: (range: Range) => boolean) {
  let range: Range | null = null;
  /** Where the mouse was let go, from the start of the selected text. */
  let point = { x: 0, y: 0 };

  const selected = () => {
    const selection = document.getSelection();
    return selection && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  };
  function place() {
    const box = range && document.querySelector<HTMLElement>(SELECTION_MENU)?.parentElement;
    if (!range || !box) return;
    const at = beside(range, point, { width: box.offsetWidth, height: box.offsetHeight });
    if (!at) return;
    // The box can be inside something that is itself moved, so first see where zero is.
    const move = (x: number, y: number) => document.documentElement.style.setProperty(PLACE, `translate(${x}px, ${y}px)`);
    move(0, 0);
    const zero = box.getBoundingClientRect();
    move(Math.round(at.left - zero.left), Math.round(at.top - zero.top));
  }
  function follow(next: Range | null) {
    if (!next && !range) return;
    range = next;
    if (range) observer.observe(document.body, { childList: true, subtree: true });
    else observer.disconnect();
    use(placed, range !== null);
    place();
  }

  const stop = new AbortController();
  const listen = { capture: true, passive: true, signal: stop.signal };
  document.addEventListener(
    "pointerup",
    (event) => {
      if (event.target instanceof Element && inSelectionMenu(event.target)) return;
      const next = event.pointerType === "mouse" ? selected() : null;
      const start = next && [...next.getClientRects()].find(({ width, height }) => width > 0 && height > 0);
      if (start) point = { x: event.clientX - start.left, y: event.clientY - start.top };
      follow(start && inChat(next!) ? next!.cloneRange() : null);
    },
    listen,
  );
  document.addEventListener(
    "selectionchange",
    () => {
      const next = selected();
      const same =
        range && next && !range.compareBoundaryPoints(Range.START_TO_START, next) && !range.compareBoundaryPoints(Range.END_TO_END, next);
      // Changed with the keyboard: there is no pointer to be next to.
      if (range && !same) follow(null);
    },
    listen,
  );
  let placing = 0;
  const placeSoon = () => {
    if (!range) return;
    cancelAnimationFrame(placing);
    placing = requestAnimationFrame(place);
  };
  document.addEventListener("scroll", placeSoon, listen);
  window.addEventListener("resize", placeSoon, listen);
  // The menu comes up after the selection is made, and changes size with its buttons.
  const observer = new MutationObserver(placeSoon);

  return () => {
    stop.abort();
    cancelAnimationFrame(placing);
    observer.disconnect();
    use(placed, false);
    document.documentElement.style.removeProperty(PLACE);
  };
}
