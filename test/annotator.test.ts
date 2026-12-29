// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnnotator, type Annotator, type AnnotatorHost } from "../lib/annotator";
import { COLORS } from "../lib/replies";
import type { Mark, Target } from "../lib/types";

// jsdom has no layout, constructable sheets or highlights.
class Sheet {
  replaceSync() {}
}
class FakeHighlight extends Set<Range> {
  constructor(...ranges: Range[]) {
    super(ranges);
  }
}
const highlights = new Map<string, FakeHighlight>();
const box = { left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20 } as DOMRect;

const host = (overrides: Partial<AnnotatorHost> = {}): AnnotatorHost => ({
  theme: { surface: "", text: "", muted: "", border: "", hover: "" },
  zIndex: 1,
  colors: COLORS,
  comment: { icon: [], color: "amber" },
  sideChat: { icon: [] },
  trustedOnly: false,
  maxQuote: 1000,
  onTooLong: vi.fn(),
  regionOf: () => ({ key: "doc", root: document.body, lines: true, hostMenu: false, sideChat: true }),
  rootsOf: () => [document.body],
  onReply: vi.fn(),
  onComment: vi.fn(),
  onRemove: vi.fn(),
  onSideChat: vi.fn(),
  ...overrides,
});

let annotator: Annotator;
const selected = () => {
  let found: Target | null = null;
  annotator.withSelection((target) => (found = target));
  return found as Target | null;
};
beforeEach(() => {
  vi.stubGlobal("CSSStyleSheet", Sheet);
  vi.stubGlobal("Highlight", FakeHighlight);
  vi.stubGlobal("CSS", { highlights });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("DOMRect", class {
    constructor(public left = 0, public top = 0, public width = 0, public height = 0) {}
    get right() { return this.left + this.width; }
    get bottom() { return this.top + this.height; }
  });
  Object.defineProperty(document, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
  Object.defineProperty(ShadowRoot.prototype, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
  Range.prototype.getClientRects = () => [box] as unknown as DOMRectList;
});
afterEach(() => {
  annotator.dispose();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(html: string) {
  document.body.innerHTML = html;
  annotator = createAnnotator(host());
}
const line = (selector: string) => {
  const range = annotator.lineAt(document.querySelector(selector)!, document.body)!;
  return range && annotator.passageOf(range, document.body);
};

describe("lines", () => {
  it("takes a list item without the items nested in it", () => {
    render("<ul><li id=a>Retry <b>5</b> times<ul><li id=b>with backoff</li></ul></li></ul>");
    expect(line("#a")).toEqual({ quote: "Retry 5 times", occurrence: 0 });
    expect(line("#b")).toEqual({ quote: "with backoff", occurrence: 0 });
  });

  it("tells repeated lines apart", () => {
    render("<ul><li>Done.</li><li id=second>Done.</li></ul><p>Done.</p>");
    expect(line("#second")).toEqual({ quote: "Done.", occurrence: 1 });
  });

  it("keeps the cells of a table row apart and skips the header row", () => {
    render("<table><thead><tr><th id=h>Step</th></tr></thead><tbody><tr><td id=c>Migrate</td><td>Anna</td></tr></tbody></table>");
    expect(line("#c")).toEqual({ quote: "Migrate\tAnna", occurrence: 0 });
    expect(line("#h")).toBeNull();
  });

  it("keeps the line breaks and indentation of code", () => {
    render("<pre id=p><code><span>if (a) {</span>\n  <span>run();</span>\n}</code></pre>");
    expect(line("#p")?.quote).toBe("if (a) {\n  run();\n}");
  });
});

describe("passages", () => {
  const select = (start: [string, number], end: [string, number]) => {
    const text = (selector: string) => document.querySelector(selector)!.firstChild!;
    const range = document.createRange();
    range.setStart(text(start[0]), start[1]);
    range.setEnd(text(end[0]), end[1]);
    return annotator.passageOf(range, document.body)!;
  };

  it("survives a round trip through the DOM, across blocks and inline markup", () => {
    render("<p id=a>One  two</p><p id=b>three <i>four</i></p><p id=c>two three</p>");
    const passage = select(["#a", 5], ["#b", 5]);
    expect(passage).toEqual({ quote: "two\nthree", occurrence: 0 });
    expect(annotator.find(passage, document.body)!.toString()).toBe("twothree");
    // The same words again, in one block this time.
    expect(annotator.find({ ...passage, occurrence: 1 }, document.body)!.toString()).toBe("two three");
    expect(annotator.find({ ...passage, occurrence: 2 }, document.body)).toBeNull();
  });

  it("comes with the text around it when it is part of a line", () => {
    const pick = (selector: string, from: number, to: number) => {
      const text = document.querySelector(selector)!.firstChild!;
      getSelection()!.setBaseAndExtent(text, from, text, to);
      return selected()!.context;
    };
    render("<p>Before</p><ul><li id=a>go where <b>you</b> go<ul><li>nested</li></ul></li></ul><p id=b>all</p>");
    expect(pick("#a", 4, 8)).toEqual({ before: "go w", after: " you go" });
    expect(pick("#b", 0, 3)).toBeNull();
  });

  it("leaves out buttons and line numbers", () => {
    render("<div data-gutter>1</div><p id=a>call</p><button>Copy</button><p id=b>me</p>");
    expect(select(["#a", 0], ["#b", 2]).quote).toBe("call\nme");
  });

  it("leaves out text that is not shown", () => {
    render("<p id=a>one <span hidden>secret</span><span style='visibility:hidden'>unseen <i style='visibility:visible'>seen</i></span></p><p id=b>two</p>");
    expect(select(["#a", 0], ["#b", 3]).quote).toBe("one seen\ntwo");
  });

  it("takes a selection that starts above the text, and gives the range of the text itself", () => {
    document.body.innerHTML = "<div id=above> </div><section id=text><p id=a>first</p></section>";
    const root = document.querySelector("#text")!;
    const region = { key: "doc", root, lines: true, hostMenu: false, sideChat: true };
    annotator = createAnnotator(host({ regionOf: (node) => (root.contains(node) ? region : null) }));
    getSelection()!.setBaseAndExtent(document.querySelector("#above")!, 0, document.querySelector("#a")!.firstChild!, 5);
    const { passage, range } = selected()!;
    expect(passage.quote).toBe("first");
    expect(root.contains(range.startContainer)).toBe(true);
  });

  it("says when too much is selected", () => {
    document.body.innerHTML = `<p id=a>${"x".repeat(1001)}</p>`;
    const onTooLong = vi.fn();
    annotator = createAnnotator(host({ onTooLong }));
    getSelection()!.selectAllChildren(document.querySelector("#a")!);
    const run = vi.fn();
    expect(annotator.withSelection(run)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(onTooLong).toHaveBeenCalledOnce();
  });

  it("starts at the text a selection really covers", () => {
    render("<p id=a>first</p><p id=b>second</p>");
    // A triple click ends the range at the start of the next paragraph.
    expect(select(["#a", 0], ["#b", 0])).toEqual({ quote: "first", occurrence: 0 });
  });
});

const mark = (id: string, quote: string, color: Mark["color"]): Mark => ({
  id, quote, color, region: "doc", occurrence: 0, reply: null, comment: "", images: [],
});
const marked = () =>
  [...document.querySelectorAll("[data-ideal-annotations-line]")].map((line) => line.id);

describe("marks", () => {
  const words = (color: string) => [...(highlights.get(`ideal-annotations-${color}`) ?? [])].map(String);

  it("marks whole lines, and leaves nothing behind", () => {
    render("<ul><li id=a>Retry<ul><li id=b>with backoff</li></ul></li></ul><p id=c>Use Kafka</p>");
    const before = document.body.innerHTML;
    annotator.setMarks([mark("1", "Retry", "green"), mark("2", "Use Kafka", "red")]);
    // The nested item is a line of its own and stays unmarked.
    expect(marked()).toEqual(["a", "c"]);
    expect(words("green")).toEqual([]);
    annotator.setMarks([]);
    expect(document.body.innerHTML).toBe(before);
  });

  it("never writes a broken style for text without a place on screen", () => {
    render("<p id=a>Use Kafka</p>");
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    annotator.setMarks([mark("1", "Use Kafka", "red")]);
    expect(document.querySelector("#a")!.getAttribute("style")).not.toMatch(/Infinity|NaN|-\d/);
  });

  it("tints only the words when part of a line is marked", () => {
    render("<p id=a>Use Postgres for the queue</p>");
    annotator.setMarks([mark("1", "Postgres", "green")]);
    expect(marked()).toEqual(["a"]);
    expect(words("green")).toEqual(["Postgres"]);
  });

  it("ignores unrelated edits and follows changes and remounts of the marked text", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<aside></aside><main><p>Retry</p></main>";
    annotator = createAnnotator(host({ rootsOf: () => [...document.querySelectorAll("main")] }));
    const marks = [mark("1", "Retry", "green")];
    annotator.setMarks(marks);
    const reads = vi.spyOn(document, "createTreeWalker");
    annotator.setMarks([{ ...marks[0]!, comment: "Still needed?" }]);
    document.querySelector("aside")!.textContent = "Unrelated";
    await vi.advanceTimersByTimeAsync(150);
    expect(reads).not.toHaveBeenCalled();
    document.querySelector("p")!.firstChild!.nodeValue = "Done";
    await vi.advanceTimersByTimeAsync(150);
    expect(annotator.rangeOfMark("1")).toBeNull();
    document.querySelector("main")!.outerHTML = "<main><p>Retry</p></main>";
    await vi.advanceTimersByTimeAsync(150);
    expect(annotator.rangeOfMark("1")?.toString()).toBe("Retry");
  });

  it("follows virtual file lines and releases a closed viewer's sheet", async () => {
    vi.useFakeTimers();
    const file = document.body.appendChild(document.createElement("div"));
    const root = file.attachShadow({ mode: "open" });
    root.innerHTML = "<p>Retry</p>";
    annotator = createAnnotator(host({ rootsOf: () => file.isConnected ? [root] : [] }));
    annotator.setMarks([mark("1", "Retry", "green")]);
    expect(root.adoptedStyleSheets).toHaveLength(1);
    root.innerHTML = "<p>Done</p>";
    await vi.advanceTimersByTimeAsync(150);
    expect(annotator.rangeOfMark("1")).toBeNull();
    root.innerHTML = "<p>Retry</p>";
    await vi.advanceTimersByTimeAsync(150);
    expect(annotator.rangeOfMark("1")?.toString()).toBe("Retry");
    file.remove();
    await vi.advanceTimersByTimeAsync(150);
    expect(root.adoptedStyleSheets).toHaveLength(0);
    expect(annotator.rangeOfMark("1")).toBeNull();
  });
});

describe("the buttons", () => {
  const bar = () => annotator.layer.querySelector<HTMLElement>(".bar")!;
  const move = (selector: string, clientX: number, clientY: number) =>
    document.querySelector(selector)!.dispatchEvent(
      Object.assign(new MouseEvent("pointermove", { bubbles: true, composed: true, clientX, clientY })),
    );

  it("keeps the comment controls near the toolbar click as the passage scrolls", () => {
    document.body.innerHTML = "<p id=a>Use Postgres</p>";
    const onComment = vi.fn<AnnotatorHost["onComment"]>();
    annotator = createAnnotator(host({ onComment }));
    move("#a", 30, 10);
    const button = bar().querySelector('button[aria-label="Comment"]')!;
    button.dispatchEvent(new MouseEvent("click", { clientX: 920, clientY: 18, detail: 1 }));
    const [, anchor] = onComment.mock.calls[0]!;
    expect(anchor(448)).toMatchObject({ right: 944, top: 12, bottom: 24 });
    Range.prototype.getClientRects = () => [new DOMRect(0, 60, 100, 20)] as unknown as DOMRectList;
    expect(anchor(360)).toMatchObject({ right: 944, top: 72, bottom: 84 });
  });

  it("anchors Add to chat at the click or the button center for keyboard activation", () => {
    document.body.innerHTML = "<p id=a>Use Postgres</p><button>Add to chat</button>";
    const onComment = vi.fn<AnnotatorHost["onComment"]>();
    annotator = createAnnotator(host({ onComment }));
    const button = document.querySelector("button")!;
    button.getBoundingClientRect = () => new DOMRect(600, 300, 110, 30);
    for (const event of [new MouseEvent("click", { clientX: 616, clientY: 310, detail: 1 }), new MouseEvent("click")]) {
      getSelection()!.selectAllChildren(document.querySelector("#a")!);
      expect(annotator.commentSelection(event, button)).toBe(true);
      expect(getSelection()!.isCollapsed).toBe(true);
    }
    button.remove();
    expect(onComment.mock.calls[0]![1](448)).toMatchObject({ right: 640, top: 304 });
    expect(onComment.mock.calls[1]![1](448)).toMatchObject({ right: 679, top: 309 });
  });

  it("targets the row on first hover to the right of a chat table, even outside the message column", async ({ onTestFinished }) => {
    const { hoverNode } = await import("../lib/app-host");
    document.body.innerHTML = `
      <div data-page-scroll-viewport><div data-timeline-row-id="t:assistant:1"><div data-markdown-preview>
        <div id="gap"><table><thead><tr><th>Task</th><th>Owner</th></tr></thead>
        <tbody><tr><td>Plan</td><td>A</td></tr><tr><td>Ship</td><td>B</td></tr></tbody></table></div>
      </div></div></div>`;
    const onComment = vi.fn();
    annotator = createAnnotator(host({ hoverNode, onComment }));
    const table = document.querySelector("table")!;
    table.getBoundingClientRect = () => new DOMRect(0, 0, 100, 120);
    table.parentElement!.getBoundingClientRect = () => new DOMRect(0, 0, 300, 120);
    document.elementFromPoint = (x, y) => x < 100 ? table.rows[Math.floor(y / 40)]!.cells[1]! : null;
    onTestFinished(() => { Reflect.deleteProperty(document, "elementFromPoint"); });

    move("#gap", 180, 20);
    expect(bar().hidden).toBe(true);
    move("[data-page-scroll-viewport]", 360, 100);
    expect(bar().hidden).toBe(false);
    bar().getBoundingClientRect = () => new DOMRect(308, 85, 120, 30);
    bar().querySelector("button")!.click();
    expect(onComment.mock.calls[0]![0].passage.quote).toBe("Ship\tB");
    move("#gap", 180, 60);
    bar().querySelector("button")!.click();
    expect(onComment.mock.calls[1]![0].passage.quote).toBe("Plan\tA");
  });

  it("stay on marked words while the pointer crosses the rest of the line to reach them", () => {
    vi.useFakeTimers();
    render("<p id=a>Use <b id=w>Postgres</b> for the queue</p>");
    const onReply = vi.fn();
    annotator.dispose();
    annotator = createAnnotator(host({ onReply }));
    annotator.setReplies([{ name: "Agree", color: "green", icon: [] }]);
    annotator.setMarks([{ ...mark("1", "Postgres", "green"), reply: "Agree" }]);
    // The words are at 0-100 x 0-20; the buttons are drawn under them.
    bar().getBoundingClientRect = () => ({ left: 60, right: 160, top: 26, bottom: 56 }) as DOMRect;
    move("#w", 50, 10);
    move("#a", 110, 24);
    bar().querySelector("button")!.click();
    expect(onReply.mock.calls[0]![0]).toMatchObject({ id: "1", passage: { quote: "Postgres" } });
    vi.useRealTimers();
  });

  it("stay in one place right of the column, over a line that would run under them", () => {
    render("<p id=a>Short</p><p id=b>Longer</p><p id=c>A line as wide as the window</p>");
    Object.defineProperty(bar(), "offsetWidth", { value: 120 });
    Object.defineProperty(bar(), "offsetHeight", { value: 30 });
    vi.spyOn(annotator.layer.host, "clientWidth", "get").mockReturnValue(1010);
    vi.spyOn(annotator.layer.host, "clientHeight", "get").mockReturnValue(700);
    const column = vi.spyOn(document.body, "getBoundingClientRect");
    const widths: Record<string, number> = { Short: 50, Longer: 300 };
    Range.prototype.getClientRects = function (this: Range) {
      const width = widths[this.toString()] ?? 1000;
      return [{ left: 0, right: width, top: 100, bottom: 120, width, height: 20 }] as unknown as DOMRectList;
    };
    const at = (selector: string, right: number) => {
      column.mockReturnValue({ right } as DOMRect);
      annotator.hold(document.createRange());
      annotator.hold(null);
      move(selector, 10, 110);
      return [bar().style.left, bar().style.top];
    };
    expect(at("#a", 600)).toEqual(["608px", "95px"]);
    expect(at("#b", 600)).toEqual(["608px", "95px"]);
    // The window is 1024 wide, its scrollbar 14 of them.
    expect(at("#b", 1000)).toEqual(["886px", "95px"]);
    expect(at("#c", 1000)).toEqual(["886px", "70px"]);
  });

  it("offer a side chat for selected text only", () => {
    vi.useFakeTimers();
    render("<p id=a>Use Postgres</p>");
    const sideChat = () => [...bar().querySelectorAll("button")].at(-1)!;
    move("#a", 10, 10);
    expect([bar().hidden, sideChat().title, sideChat().hidden]).toEqual([false, "Ask in side chat", true]);
    getSelection()!.selectAllChildren(document.querySelector("#a")!);
    document.dispatchEvent(new MouseEvent("pointerup", { clientX: 10, clientY: 10 }));
    vi.runAllTimers();
    expect([bar().hidden, sideChat().hidden]).toEqual([false, false]);
    vi.useRealTimers();
  });

  it("make way for an open comment", () => {
    render("<p id=a>Use Postgres</p>");
    move("#a", 10, 10);
    expect(bar().hidden).toBe(false);
    annotator.hold(annotator.lineAt(document.querySelector("#a")!, document.body));
    move("#a", 12, 10);
    expect(bar().hidden).toBe(true);
    annotator.hold(null);
    move("#a", 14, 10);
    expect(bar().hidden).toBe(false);
  });

  it("read the region only on click, using the current text and exact occurrence", async () => {
    document.body.innerHTML = "<p id=a>Use Kafka</p><p id=b>Use Postgres</p>";
    const onComment = vi.fn();
    annotator = createAnnotator(host({ onComment }));
    const reads = vi.spyOn(document, "createTreeWalker");
    for (let x = 10; x < 20; x++) move("#a", x, 10);
    move("#b", 30, 10);
    document.querySelector("#b")!.firstChild!.nodeValue = "Use Kafka";
    await Promise.resolve();
    expect(reads).not.toHaveBeenCalled();
    bar().querySelector("button")!.click();
    expect(reads).toHaveBeenCalledOnce();
    expect(onComment.mock.calls[0]![0].passage).toEqual({ quote: "Use Kafka", occurrence: 1 });
    annotator.setMarks([mark("1", "Use Kafka", "red")]);
    reads.mockClear();
    for (let x = 50; x < 60; x++) move("#a", x, 10);
    bar().querySelector("button")!.click();
    expect(onComment.mock.calls[1]![0].id).toBe("1");
    expect(reads).not.toHaveBeenCalled();
  });

  it("show the pressed state beyond a row only for that exact row", () => {
    document.body.innerHTML = "<table><tbody><tr id=a><td>Retry</td></tr><tr><td>Stop</td></tr></tbody></table>";
    const onReply = vi.fn();
    annotator = createAnnotator(host({ onReply }));
    annotator.setReplies([{ name: "Agree", color: "green", icon: [] }]);
    const button = bar().querySelector("button")!;
    move("#a", 230, 10);
    for (const quote of ["Retry Stop", "try", "Retry"]) {
      annotator.setMarks([{ ...mark("1", quote, "green"), reply: "Agree" }]);
      expect(button.getAttribute("aria-pressed")).toBe(String(quote === "Retry"));
    }
    button.click();
    expect(onReply.mock.calls[0]![0]).toMatchObject({ id: "1", passage: { quote: "Retry" } });
  });

  it("do not say what has been hidden since the pointer came to the line", () => {
    render("<p id=a>Use Postgres <span>on Mars</span></p>");
    const onReply = vi.fn();
    annotator.dispose();
    annotator = createAnnotator(host({ onReply }));
    annotator.setReplies([{ name: "Agree", color: "green", icon: [] }]);
    move("#a", 10, 10);
    document.querySelector("span")!.hidden = true;
    bar().querySelector("button")!.click();
    expect(onReply.mock.calls[0]![0].passage.quote).toBe("Use Postgres");
  });

  it("disable only quick replies while the passage has a comment", () => {
    document.body.innerHTML = "<p id=a>Use Postgres</p>";
    const onReply = vi.fn();
    annotator = createAnnotator(host({ onReply }));
    annotator.setReplies([{ name: "Agree", color: "green", icon: [] }]);
    const reply = bar().querySelector<HTMLButtonElement>('[aria-label="Agree"]')!;
    const comment = bar().querySelector<HTMLButtonElement>('[aria-label="Comment"]')!;
    move("#a", 10, 10);
    annotator.setMarks([{ ...mark("1", "Use Postgres", "amber"), comment: "Why?" }]);
    expect(reply.disabled).toBe(true);
    expect(comment.disabled).toBe(false);
    expect(comment.getAttribute("aria-pressed")).toBe("true");
    reply.click();
    expect(onReply).not.toHaveBeenCalled();
    annotator.setMarks([]);
    expect(reply.disabled).toBe(false);
    reply.click();
    expect(onReply).toHaveBeenCalledOnce();
  });

  it("leave selected text to the host where it has a menu of its own", () => {
    document.body.innerHTML = "<p id=a>Use Postgres</p>";
    const region = { key: "doc", root: document.body, lines: true, sideChat: true };
    for (const hostMenu of [true, false]) {
      vi.useFakeTimers();
      annotator = createAnnotator(host({ regionOf: () => ({ ...region, hostMenu }) }));
      getSelection()!.selectAllChildren(document.querySelector("#a")!);
      document.dispatchEvent(new MouseEvent("pointerup", { clientX: 10, clientY: 10 }));
      vi.runAllTimers();
      expect(bar().hidden).toBe(hostMenu);
      move("#a", 10, 10);
      expect(bar().hidden).toBe(hostMenu);
      if (hostMenu) annotator.dispose();
      vi.useRealTimers();
    }
  });
});

describe("a tap", () => {
  const bar = () => annotator.layer.querySelector<HTMLElement>(".bar")!;
  const send = (selector: string, type: string, pointerType = "touch") =>
    document.querySelector(selector)!.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, composed: true, clientX: 50, clientY: 10 }), { pointerType }),
    );
  const tap = (selector: string) => {
    for (const type of ["pointerdown", "pointerup", "click"]) send(selector, type);
    vi.runAllTimers();
  };
  const open = () => !bar().hidden;
  /** Presses the comment button, which says what the buttons are for. */
  const comment = () => {
    bar().querySelector<HTMLElement>('[aria-label="Comment"]')!.click();
    return onComment.mock.lastCall![0].passage.quote;
  };
  const onComment = vi.fn<AnnotatorHost["onComment"]>();
  const start = (html: string, overrides: Partial<AnnotatorHost> = {}) => {
    vi.useFakeTimers();
    document.body.innerHTML = html;
    annotator = createAnnotator(host({ onComment, ...overrides }));
    annotator.setReplies([{ name: "Agree", color: "green", icon: [] }]);
  };

  it("brings up the buttons for a line, moves them to another, and puts them away", () => {
    start("<p id=a>Use <b id=w>Postgres</b></p><table><thead><tr><th id=h>Step</th></tr></thead><tbody><tr><td id=c>Migrate</td></tr></tbody></table>");
    tap("#w");
    expect([open(), highlights.has("ideal-annotations-focus")]).toEqual([true, false]);
    expect([comment(), open()]).toEqual(["Use Postgres", false]);
    tap("#w");
    tap("#c");
    expect(comment()).toBe("Migrate");
    tap("#c");
    tap("#c");
    expect(open()).toBe(false);
    tap("#a");
    tap("#h");
    expect(open()).toBe(false);
  });

  it("gives a reply and puts the buttons away", () => {
    const onReply = vi.fn();
    start("<p id=a>Use Postgres</p>", { onReply });
    tap("#a");
    bar().querySelector("button")!.click();
    expect(onReply.mock.calls[0]![0]).toMatchObject({ id: null, passage: { quote: "Use Postgres", occurrence: 0 } });
    expect(open()).toBe(false);
  });

  it("on marked text brings up the buttons instead of taking the reply back", () => {
    const [onRemove, onReply] = [vi.fn(), vi.fn()];
    start("<p id=a>Use Postgres</p>", { onRemove, onReply });
    annotator.setMarks([{ ...mark("1", "Use Postgres", "green"), reply: "Agree" }]);
    tap("#a");
    expect(onRemove).not.toHaveBeenCalled();
    const agree = bar().querySelector("button")!;
    expect([open(), agree.getAttribute("aria-pressed")]).toEqual([true, "true"]);
    agree.click();
    expect(onReply.mock.calls[0]![0]).toMatchObject({ id: "1" });
  });

  it("does nothing on a link or button except putting the buttons away", () => {
    start("<p id=a>See <a id=link>the docs</a></p>");
    tap("#link");
    expect(open()).toBe(false);
    tap("#a");
    tap("#link");
    expect(open()).toBe(false);
  });

  it("that drops a selection only does that", () => {
    const region = { key: "doc", root: document.body, lines: true, hostMenu: true, sideChat: true };
    start("<p id=a>Use Postgres</p><p id=b>Use Kafka</p>", { regionOf: () => region });
    getSelection()!.selectAllChildren(document.querySelector("#a")!);
    document.dispatchEvent(new Event("selectionchange"));
    vi.runAllTimers();
    send("#b", "pointerdown");
    getSelection()!.removeAllRanges();
    send("#b", "pointerup");
    vi.runAllTimers();
    send("#b", "click");
    expect(open()).toBe(false);
    tap("#b");
    expect(open()).toBe(true);
  });

  it("is not a scroll, which leaves the buttons as they are", () => {
    start("<p id=a>Use Postgres</p><p id=b>Use Kafka</p>");
    const scroll = (selector: string) => {
      for (const type of ["pointerdown", "pointermove", "pointercancel"]) send(selector, type);
      vi.runAllTimers();
    };
    scroll("#a");
    expect(open()).toBe(false);
    tap("#a");
    scroll("#b");
    expect([open(), comment()]).toEqual([true, "Use Postgres"]);
  });

  it("is not a mouse click, which leaves an unmarked line alone", () => {
    start("<p id=a>Use Postgres</p>");
    for (const type of ["pointerdown", "pointerup", "click"]) send("#a", type, "mouse");
    vi.runAllTimers();
    expect(open()).toBe(false);
  });
});

describe("marked text", () => {
  it("opens a comment on click, and takes back a quick reply", () => {
    render("<p id=a>Use Postgres</p>");
    const [onComment, onRemove] = [vi.fn(), vi.fn()];
    annotator.dispose();
    annotator = createAnnotator(host({ onComment, onRemove }));
    const click = () =>
      document.querySelector("#a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, clientX: 50, clientY: 10 }));
    annotator.setMarks([{ ...mark("1", "Use Postgres", "green"), reply: "Agree" }]);
    click();
    expect(onComment).not.toHaveBeenCalled();
    expect(onRemove.mock.calls[0]![0]).toMatchObject({ id: "1" });
    annotator.setMarks([{ ...mark("2", "Use Postgres", "green"), reply: "Agree", comment: "Why?" }]);
    click();
    expect(onComment.mock.calls[0]![0]).toMatchObject({ id: "2" });
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("is shown on request until the next press, also when it is not in the message box", () => {
    render("<p id=a>Use Postgres for the queue</p>");
    const strong = () => [...(highlights.get("ideal-annotations-green-hovered") ?? [])].map(String);
    expect(annotator.reveal(mark("sent", "Kafka", "green"))).toBeNull();
    expect(String(annotator.reveal(mark("sent", "Postgres", "green")))).toBe("Postgres");
    expect([marked(), strong()]).toEqual([["a"], ["Postgres"]]);
    document.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect([marked(), strong()]).toEqual([[], []]);
    // A press on the buttons can change the reply, and with it the color.
    annotator.reveal(mark("1", "Postgres", "green"));
    annotator.layer.host.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
    annotator.setMarks([mark("1", "Postgres", "red")]);
    expect([...highlights.get("ideal-annotations-red")!].map(String)).toEqual(["Postgres"]);
    expect(highlights.has("ideal-annotations-green")).toBe(false);
  });

  it("lights up while its pill is under the pointer, and leaves what a click has shown", () => {
    render("<p id=a>Use Postgres for the queue</p><p id=b>Skip Kafka</p>");
    const strong = () => [...(highlights.get("ideal-annotations-green-hovered") ?? [])].map(String);
    annotator.setMarks([mark("1", "Postgres", "green")]);
    expect([marked(), strong()]).toEqual([["a"], []]);
    annotator.point(mark("1", "Postgres", "green"));
    expect([marked(), strong()]).toEqual([["a"], ["Postgres"]]);
    // From a message already sent.
    annotator.point(mark("sent", "Kafka", "green"));
    expect([marked(), strong()]).toEqual([["a", "b"], ["Kafka"]]);
    annotator.point(null);
    expect([marked(), strong()]).toEqual([["a"], []]);
    annotator.reveal(mark("sent", "Kafka", "green"));
    annotator.point(mark("sent", "Kafka", "green"));
    expect(strong()).toEqual(["Kafka"]);
    annotator.point(null);
    expect([marked(), strong()]).toEqual([["a", "b"], ["Kafka"]]);
  });

  it("is found by its line in a source file, of which bb renders only a part", () => {
    const rows = (...numbers: number[]) => numbers.map((number) => `<div data-line="${number}">${number % 10 ? "x" : "return user ?? find(user)"}</div>`).join("");
    const secondUser = { ...mark("1", "user", "green"), occurrence: 7, line: { number: 510, before: "return user ?? find(" } };
    const at = () => {
      const range = annotator.reveal(secondUser);
      return range && [range.startContainer.parentElement!.dataset.line, range.startOffset];
    };
    render(rows(10, 20, 30, 40));
    expect(at()).toBeNull();
    document.body.innerHTML = rows(480, 490, 500, 505, 510, 520);
    expect(at()).toEqual(["510", 20]);
    // Edits have moved it.
    document.body.innerHTML = rows(480, 509, 510).replaceAll("510", "511").replaceAll("509", "510");
    expect(at()).toEqual(["511", 20]);
    // A preview has no line numbers.
    document.body.innerHTML = "<p id=a>user, user</p>";
    expect(annotator.reveal({ ...secondUser, occurrence: 1 })!.startOffset).toBe(6);
  });

  it("does not take a repeat elsewhere in a source file for the marked one", () => {
    render('<div id=a data-line="1">find</div><div id=b data-line="2">find</div>');
    annotator.setMarks([{ ...mark("1", "find", "green"), line: { number: 2, before: "" } }]);
    getSelection()!.selectAllChildren(document.querySelector("#a")!);
    expect(selected()).toMatchObject({ id: null, passage: { occurrence: 0 } });
    getSelection()!.selectAllChildren(document.querySelector("#b")!);
    expect(selected()).toMatchObject({ id: "1" });
  });

  it("is the same annotation when it is selected again", () => {
    render("<p id=a>Use Postgres</p>");
    annotator.setMarks([{ ...mark("1", "Use Postgres", "green"), reply: "Agree" }]);
    getSelection()!.selectAllChildren(document.querySelector("#a")!);
    expect(selected()).toMatchObject({ id: "1" });
  });
});
