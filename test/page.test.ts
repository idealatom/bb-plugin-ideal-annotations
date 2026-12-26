import { expect, it } from "vitest";
import { installExpression, updateExpression } from "../lib/page";
import { COLORS } from "../lib/replies";

// The annotator travels to Browser pages as text, so a reference to anything
// outside the two functions would only fail there.
it("installs in a page with nothing but the page's own globals", () => {
  const theme = { surface: "", text: "", muted: "", border: "", hover: "" };
  const install = new Function("bb", "document", "globalThis", `return ${installExpression({ theme, colors: COLORS, comment: { icon: [], color: "amber" }, sideChat: { icon: [] }, imageIcon: [], maxImages: 1 })}`);
  expect(install({}, { body: null }, {})).toBe(false);
});

it("passes the state as data", () => {
  const states: string[] = [];
  const page = { __idealAnnotations: { update: (state: string) => (states.push(state), true) } };
  const state = { sideChat: true, replies: [], marks: [{ id: "1", region: "page", quote: '"`${x}`\n</script>', occurrence: 0, color: "red" as const, reply: null, comment: "", images: [] }] };
  expect(new Function("globalThis", `return ${updateExpression(state)}`)(page)).toBe(true);
  expect(JSON.parse(states[0]!)).toEqual(state);
  expect(new Function("globalThis", `return ${updateExpression(state)}`)({})).toBe(false);
});
