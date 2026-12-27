// How a pill looks in the message box and in a sent message. bb draws the pill;
// the plugin picks its artwork by name, and bb writes that name on the element.
// It carries the color and source too. The cross is drawn with CSS and clicks
// on it are told by place.
import { COMMENT_ICON, ICONS, SCREENSHOT_ICON, type IconName } from "./icons";
import { COLOR_NAMES, COLORS, COMMENT_COLOR, ICON_NAMES } from "./replies";
import type { Annotation } from "./schema";
import type { Color } from "./types";

declare const __BB_PLUGIN_ID__: string;

const PREFIX = `${__BB_PLUGIN_ID__}/`;
const iconId = (color: Color, icon: IconName | "comment" | "screenshot") => `${PREFIX}${color}-${icon}`;

export function pillIcon({ reply, source }: Annotation) {
  const id = reply ? iconId(reply.color, reply.icon) : iconId(COMMENT_COLOR, source.kind === "screenshot" ? "screenshot" : "comment");
  switch (source.kind) {
    case "file":
    case "diff":
      return `${id}-file`;
    case "page":
    case "screenshot":
      return `${id}-browser`;
    default:
      return id;
  }
}

/** The icon of a quick reply in bb's selection menu, by its place in the list. */
export const replyIcon = (index: number) => `${PREFIX}reply-${index}`;

/** bb stores names in sent messages. Register them all without keeping a second catalog. */
export function* pillIcons() {
  function* variants(id: string, paths: string[]) {
    yield { id, paths, source: undefined };
    yield { id: `${id}-file`, paths, source: ICONS["file-text"] };
    yield { id: `${id}-browser`, paths, source: ICONS.globe };
  }
  yield* variants(iconId(COMMENT_COLOR, "comment"), COMMENT_ICON);
  yield* variants(iconId(COMMENT_COLOR, "screenshot"), SCREENSHOT_ICON);
  for (const color of COLOR_NAMES) for (const icon of ICON_NAMES) yield* variants(iconId(color, icon), ICONS[icon]);
}

/** The cross and the space around it, at the right end of a pill. */
const CROSS_WIDTH = 20;
const CROSS = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.5' stroke-linecap='round'%3E%3Cpath d='M18 6 6 18M6 6l12 12'/%3E%3C/svg%3E")`;
const PILL = `[data-prompt-mention-resource*='"pluginId":"${__BB_PLUGIN_ID__}"']`;
/** In a message box; a sent message keeps its pills. */
const REMOVABLE = `[contenteditable="true"] ${PILL}`;

const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  ${COLOR_NAMES.map((color) => {
    const pill = `[data-prompt-mention-resource*='"icon":"${PREFIX}${color}-']`;
    return `
      ${pill} { background-color: rgb(${COLORS[color]} / 0.08) !important; border-color: rgb(${COLORS[color]} / 0.16) !important }
      ${pill} svg:last-of-type { color: color-mix(in oklab, rgb(${COLORS[color]}) 60%, var(--muted-foreground)) }`;
  }).join("")}
  ${PILL} { cursor: pointer }
  /* bb gives the icon a square box. Size a pair by its height instead. */
  ${PILL} [data-icon-root]:has(> svg + svg) { width: auto; gap: 3px }
  ${PILL} [data-icon-root] svg { width: auto; aspect-ratio: 1 }
  ${REMOVABLE}::after {
    content: ""; flex: none; align-self: center; width: 11px; height: 11px; margin-left: 2px;
    background: currentColor; mask: ${CROSS} center / contain no-repeat; opacity: 0.45;
  }
  ${REMOVABLE}:hover::after { opacity: 0.9 }
`);

export const isOnCross = (pill: Element, { clientX }: MouseEvent) => clientX >= pill.getBoundingClientRect().right - CROSS_WIDTH;

/** Styles the pills until the returned function is called. */
export function stylePills() {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return () => void (document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet));
}
