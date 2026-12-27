// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ICONS, SCREENSHOT_ICON } from "../lib/icons";
import { DEFAULT_REPLIES } from "../lib/replies";
import type { Annotation, Source } from "../lib/schema";

vi.hoisted(() => (globalThis.CSSStyleSheet.prototype.replaceSync = () => {}));
vi.mock("@get-bb/plugin-sdk/app", () => ({ experimental_Icon: () => null }));
const { PillTooltip } = await import("../components/PillTooltip");
const { pillIcon, pillIcons } = await import("../lib/pills");

const annotation = (source: Source): Annotation => ({
  id: "a", region: "r", source, occurrence: 0, context: null, images: [],
  quote: source.kind === "screenshot" ? "" : "Save", comment: "Looks good", reply: null,
});

function preview(source: Source) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<PillTooltip annotation={annotation(source)} pill={host} />);
  return [...host.querySelectorAll("p")].map((p) => p.textContent);
}

it("places the origin before the quote and comment, with only the lines bb supplied", () => {
  const file = { kind: "file", path: "src/ui.ts" } as const;
  expect(preview({ kind: "message" })).toEqual(["Thread", "Save", "Looks good"]);
  expect(preview(file)[0]).toBe("File · src/ui.ts");
  expect(preview({ ...file, lines: [8, 8] })[0]).toBe("File · src/ui.ts:8");
  expect(preview({ ...file, lines: [8, 12] })[0]).toBe("File · src/ui.ts:8–12");
  expect(preview({ kind: "diff", path: file.path, tab: "Diff" })[0]).toBe("Diff · src/ui.ts");
});

it("shows the saved page address even for a screenshot without a title or quote", () => {
  const url = "https://shop.test/cart?q=1&lang=en";
  expect(preview({ kind: "page", title: "Cart", url })).toEqual(["Browser · Cart", url, "Save", "Looks good"]);
  expect(preview({ kind: "screenshot", title: "", url })).toEqual(["Screenshot", url, "Looks good"]);
});

it("keeps the reply artwork and the original chat icon names", () => {
  const reply = DEFAULT_REPLIES[0]!;
  const icons = [...pillIcons()];
  const icon = (value: Annotation) => icons.find(({ id }) => id === pillIcon(value));
  const page = { url: "https://shop.test", title: "Cart" };
  expect(icon({ ...annotation({ kind: "message" }), reply })?.id).toBe("ideal-annotations/green-thumbs-up");
  expect(icon({ ...annotation({ kind: "file", path: "a" }), reply })).toMatchObject({ source: ICONS["file-text"], paths: ICONS[reply.icon] });
  expect(icon({ ...annotation({ kind: "page", ...page }), reply })).toMatchObject({ source: ICONS.globe, paths: ICONS[reply.icon] });
  expect(icon(annotation({ kind: "screenshot", ...page }))).toMatchObject({ source: ICONS.globe, paths: SCREENSHOT_ICON });
  expect(new Set(icons.map(({ id }) => id)).size).toBe(icons.length);
});
