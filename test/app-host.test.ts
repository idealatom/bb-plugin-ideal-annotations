// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { rootsOf } from "../lib/app-host";
import { PAGE_REGION } from "../lib/page";

vi.stubGlobal("CSS", { escape: (text: string) => text });

it("finds what bb shows, and leaves Browser pages to their own annotator", () => {
  document.body.innerHTML = `<div data-timeline-row-id="m1"><p>text</p></div>`;
  expect(rootsOf("message m1")).toHaveLength(1);
  expect(rootsOf("message m2")).toEqual([]);
  expect(rootsOf(PAGE_REGION)).toEqual([]);
});
