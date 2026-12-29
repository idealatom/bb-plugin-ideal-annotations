// The annotator: buttons next to selected text and hovered or tapped lines, and colored
// marks on the passages already annotated. Plain DOM, one implementation for
// bb's own page (lib/app-host.ts) and for pages in Browser tabs (lib/page.ts).
//
// `createAnnotator` is also sent to Browser pages as text (Function#toString),
// so everything it uses at runtime must be declared inside it.
//
// No element is added to the text, and nothing in it moves. A mark is a bar and a
// tint on the lines it is in, set through one attribute and custom properties: in
// the line's background when its padding has room for the bar, otherwise in a
// border image that reaches out to the left, which takes no space. Words inside a
// line are tinted with a CSS custom highlight. The buttons live in one fixed layer
// with its own shadow root.
import type { Color, Context, Mark, Passage, Region, ReplyButton, Target, Theme } from "./types";

type Point = { x: number; y: number };
export type CommentAnchor = (width: number) => DOMRect;

export type AnnotatorHost = {
  theme: Theme;
  zIndex: number;
  /** "red green blue" of every color. */
  colors: Record<Color, string>;
  /** How the comment button looks. */
  comment: { icon: string[]; color: Color };
  sideChat: { icon: string[] };
  /** Ignore events that page scripts made up. */
  trustedOnly: boolean;
  /** The longest quote that can be annotated, and what to do about a longer one. */
  maxQuote: number;
  onTooLong(): void;
  /** The annotatable region a node belongs to, if any. */
  regionOf(node: Node): Region | null;
  /** The text a hover belongs to when its hit area extends past the text itself. */
  hoverNode?(node: Node, event: MouseEvent): Node;
  /** The places on screen that show a region right now. */
  rootsOf(region: string): (Element | ShadowRoot)[];
  /** The buttons for selected text appeared or went away. */
  onSelectionBar?(shown: boolean): void;
  onReply(target: Target, name: string): void;
  onComment(target: Target, anchor: CommentAnchor): void;
  onRemove(target: Target): void;
  onSideChat(target: Target): void;
};

export type Annotator = ReturnType<typeof createAnnotator>;

export function createAnnotator(host: AnnotatorHost) {
  const RGB = host.colors;
  const FOCUS = "ideal-annotations-focus";
  const markName = (color: string) => `ideal-annotations-${color}`;
  const hoveredName = (color: string) => `${markName(color)}-hovered`;
  const LAYER_TAG = "ideal-annotations-layer";
  const SKIPPED = `button, input, textarea, select, script, style, noscript, template, svg, [aria-hidden="true"], [data-gutter], ${LAYER_TAG}`;
  /** A click on one of these has a meaning of its own. */
  const CONTROLS = "a, button, input, textarea, select, summary, img, [role='button'], [contenteditable]";
  const BLOCKS = new Set(
    "ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DETAILS DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL".split(" "),
  );
  const LINE = "data-ideal-annotations-line";
  const HOVERED_LINE = "data-ideal-annotations-hovered";
  const BAR = 3;
  /** From the left edge of the bar to the text. */
  const GUTTER = 8;
  /** A line with this much padding has the bar inside. */
  const ROOMY = 6;
  /** How strong the color of a marked line is, also under the pointer. */
  const TINT = 0.12;
  const HOVERED_TINT = 0.24;
  /** How far a mark reaches above and below its text. */
  const LEADING = 3;
  /** How much text around part of a line goes with it. */
  const CONTEXT = 200;
  const HIDE_DELAY = 250;
  /** How long the pointer may rest on its way to the buttons. */
  const REACH_DELAY = 400;
  const REPAINT_DELAY = 120;
  const EDGE = 4;

  // ---- text: ranges <-> passages -------------------------------------------

  /** The visible text of `root`, whitespace collapsed, with each character's place in the DOM. */
  function readText(root: Node) {
    const nodes: Text[] = [];
    const blocks: Node[] = [];
    const characters: string[] = [];
    const owners: number[] = [];
    const offsets: number[] = [];
    let gap = false;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const shown = !node.parentElement || getComputedStyle(node.parentElement).visibility === "visible";
        return shown ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
      const element = node as Element;
      if (element.matches(SKIPPED) || getComputedStyle(element).display === "none") return NodeFilter.FILTER_REJECT;
      return element.tagName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType !== Node.TEXT_NODE) {
        gap = true;
        continue;
      }
      let block: Node | null = node.parentNode;
      while (block && block !== root && !BLOCKS.has(block.nodeName)) block = block.parentNode;
      if (block !== blocks.at(-1)) gap = true;
      const text = node as Text;
      nodes.push(text);
      blocks.push(block ?? root);
      for (let offset = 0; offset < text.data.length; offset++) {
        const character = text.data[offset]!;
        if (/\s/.test(character)) {
          gap = true;
          continue;
        }
        if (gap && characters.length > 0) {
          characters.push(" ");
          owners.push(-1);
          offsets.push(-1);
        }
        gap = false;
        characters.push(character);
        owners.push(nodes.length - 1);
        offsets.push(offset);
      }
    }
    return { text: characters.join(""), nodes, blocks, owners, offsets };
  }
  type PageText = ReturnType<typeof readText>;

  /** What to write between two characters that have whitespace between them. */
  function separator(page: PageText, before: number, after: number): string {
    const [a, b] = [page.owners[before]!, page.owners[after]!];
    const [from, to] = [page.offsets[before]! + 1, page.offsets[after]!];
    const [blockA, blockB] = [page.blocks[a]!, page.blocks[b]!];
    const raw =
      a === b
        ? page.nodes[a]!.data.slice(from, to)
        : page.nodes[a]!.data.slice(from) +
          page.nodes.slice(a + 1, b).map((node) => node.data).join("") +
          page.nodes[b]!.data.slice(0, to);
    if (blockA instanceof Element && blockA.closest("pre")) {
      return blockA === blockB ? raw : `\n${raw.replace(/\n/g, "")}`;
    }
    if (blockA === blockB) return raw === "" ? "\n" : " ";
    const cells = /^T[DH]$/;
    const sameRow = cells.test(blockA.nodeName) && cells.test(blockB.nodeName) && blockA.parentNode === blockB.parentNode;
    return sameRow ? "\t" : "\n";
  }

  /** The part of `range` inside `root` as a passage, or null when it holds no text. */
  const passageOf = (range: Range, root: Node) => passageIn(range, readText(root));

  function passageIn(range: Range, page: PageText): Passage | null {
    const spans = page.nodes.map((node) =>
      range.intersectsNode(node)
        ? [
            node === range.startContainer ? range.startOffset : 0,
            node === range.endContainer ? range.endOffset : node.length,
          ]
        : null,
    );
    let first = -1;
    let last = -1;
    page.owners.forEach((owner, index) => {
      const span = owner < 0 ? null : spans[owner];
      if (!span || page.offsets[index]! < span[0]! || page.offsets[index]! >= span[1]!) return;
      if (first < 0) first = index;
      last = index;
    });
    if (first < 0) return null;
    const needle = page.text.slice(first, last + 1);
    let occurrence = 0;
    for (let at = page.text.indexOf(needle); at < first; at = page.text.indexOf(needle, at + 1)) occurrence++;
    let quote = "";
    for (let index = first; index <= last; index++) {
      quote += page.owners[index]! < 0 ? separator(page, index - 1, index + 1) : page.text[index];
    }
    return { quote, occurrence };
  }

  /** The first and last character of a passage in the text. */
  function locate({ quote, occurrence, line }: Passage & Pick<Mark, "line">, page: PageText): [first: number, last: number] | null {
    const needle = quote.replace(/\s+/g, " ").trim();
    if (!needle) return null;
    const repeats: number[] = [];
    for (let at = page.text.indexOf(needle); at >= 0; at = page.text.indexOf(needle, at + 1)) repeats.push(at);
    let at = repeats[occurrence];
    const numbers = line ? page.nodes.map((node) => Number(node.parentElement?.closest("[data-line]")?.getAttribute("data-line") ?? 0)) : [];
    if (line && numbers.some(Boolean)) {
      // The nearest one, as edits can have moved it.
      const distance = (at: number) =>
        Math.abs(numbers[page.owners[at]!]! - line.number) + (page.text.endsWith(line.before, at) ? 0 : 0.5);
      at = numbers.includes(line.number) ? repeats.sort((a, b) => distance(a) - distance(b))[0] : undefined;
    }
    return at === undefined ? null : [at, at + needle.length - 1];
  }

  function rangeOf(page: PageText, first: number, last: number): Range {
    const range = document.createRange();
    range.setStart(page.nodes[page.owners[first]!]!, page.offsets[first]!);
    range.setEnd(page.nodes[page.owners[last]!]!, page.offsets[last]! + 1);
    return range;
  }

  /** The line a node is in: a paragraph, heading, list item, table row, code block, or line of a source file. */
  function lineOf(node: Node, root: Node): HTMLElement | null {
    const element = node instanceof Element ? node : node.parentElement;
    for (const selector of ["[data-line]", "pre, tr", "li", "p, h1, h2, h3, h4, h5, h6, dt, dd"]) {
      const line = element?.closest<HTMLElement>(selector);
      if (line && line !== root && root.contains(line)) return line;
    }
    return null;
  }

  /** The line a character is in, or null for text directly in the root. */
  function lineOfCharacter(page: PageText, root: Node, index: number): HTMLElement | null {
    const node = page.nodes[page.owners[index]!];
    if (!node) return null;
    // Text outside any such element, as on many web pages, takes the box it is in.
    const line = lineOf(node, root) ?? page.blocks[page.owners[index]!]!;
    return line instanceof HTMLElement && line !== root ? line : null;
  }

  function contextOf(page: PageText, root: Node, first: number, last: number): Context | null {
    const line = lineOfCharacter(page, root, first);
    if (!line || line !== lineOfCharacter(page, root, last)) return null;
    const reach = (from: number, step: 1 | -1) => {
      let end = from;
      while (Math.abs(end - from) < CONTEXT) {
        const next = page.owners[end + step] === -1 ? end + 2 * step : end + step;
        if (lineOfCharacter(page, root, next) !== line) return { end, cut: "" };
        end = next;
      }
      return { end, cut: "…" };
    };
    const [start, end] = [reach(first, -1), reach(last, 1)];
    const before = start.cut + page.text.slice(start.end, first);
    const after = page.text.slice(last + 1, end.end + 1) + end.cut;
    return before || after ? { before, after } : null;
  }

  /** The text of the line under the pointer. */
  function lineAt(node: Node, root: Node): Range | null {
    const line = lineOf(node, root);
    // A table's header row names the columns; there is nothing to reply to.
    if (!line || line.closest("thead")) return null;
    const range = document.createRange();
    range.selectNodeContents(line);
    // The items of a nested list are lines of their own.
    const nested = line.tagName === "LI" ? line.querySelector("ul, ol") : null;
    if (nested) range.setEndBefore(nested);
    return range;
  }

  const rectsOf = (range: Range) => [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);

  // ---- marks ---------------------------------------------------------------

  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    [${LINE}="inside"] {
      background-image: var(--ideal-annotations-image) !important;
      background-size: var(--ideal-annotations-size) !important;
      background-position: var(--ideal-annotations-position) !important;
      background-repeat: no-repeat !important;
      background-origin: border-box !important;
    }
    [${LINE}="outside"] { border-image: var(--ideal-annotations-image) !important }
    ${Object.entries(RGB)
      .map(([color, rgb]) => `::highlight(${markName(color)}), ::highlight(${hoveredName(color)}) { background-color: rgb(${rgb} / 0.2) }`)
      .join("\n")}
    [${HOVERED_LINE}] { cursor: pointer !important }
    ::highlight(${FOCUS}) { background-color: rgb(${RGB.gray} / 0.22) }
  `);
  const roots = new Map<string, (Element | ShadowRoot)[]>();
  let trees = new Set<Document | ShadowRoot>();

  /** A file viewer's shadow tree needs our styles only while it has marks or an open comment. */
  function updateSheets() {
    const next = new Set<Document | ShadowRoot>();
    for (const group of roots.values()) for (const root of group) next.add(root.getRootNode() as Document | ShadowRoot);
    if (held?.startContainer.isConnected) next.add(held.startContainer.getRootNode() as Document | ShadowRoot);
    for (const tree of trees) {
      if (!next.has(tree)) tree.adoptedStyleSheets = tree.adoptedStyleSheets.filter((other) => other !== sheet);
    }
    for (const tree of next) {
      if (!trees.has(tree)) tree.adoptedStyleSheets = [...tree.adoptedStyleSheets, sheet];
    }
    trees = next;
  }

  /** One mark's part of one line, measured from the top of the line; `outset` is how far left of the line it starts. */
  type Strip = {
    id: string; range: Range; line: HTMLElement; color: Color; whole: boolean; top: number; height: number; outset: number;
  };

  let marks: Mark[] = [];
  /** The mark under the pointer, which a click acts on. */
  let hovered: string | null = null;
  /** The annotation the user asked to see, until the next press. It need not be an attached one. */
  let shown: Mark | null = null;
  /** The annotation whose pill is under the pointer. It need not be an attached one either. */
  let pointed: Mark | null = null;
  const isLit = (id: string) => id === hovered || id === shown?.id || id === pointed?.id;
  const painted = new Map<string, Range[]>();
  let strips: Strip[] = [];
  const lines = new Set<HTMLElement>();
  /** The passage a comment is being written for. */
  let held: Range | null = null;

  /** The lines a passage is in, each with its own part of it, and whether it takes up all of them. */
  function linesOf(page: PageText, root: Node, first: number, last: number) {
    const parts = new Map<HTMLElement | null, [first: number, last: number]>();
    let owner = -1;
    let line: HTMLElement | null = null;
    for (let index = first; index <= last; index++) {
      if (page.owners[index]! < 0) continue;
      if (page.owners[index] !== owner) line = lineOfCharacter(page, root, index);
      owner = page.owners[index]!;
      const part = parts.get(line);
      if (part) part[1] = index;
      else parts.set(line, [index, index]);
    }
    const before = lineOfCharacter(page, root, page.owners[first - 1] === -1 ? first - 2 : first - 1);
    const after = lineOfCharacter(page, root, page.owners[last + 1] === -1 ? last + 2 : last + 1);
    const whole = !parts.has(null) && !(before && parts.has(before)) && !(after && parts.has(after));
    return { whole, parts: [...parts].flatMap(([line, [from, to]]) => (line ? [{ line, range: rangeOf(page, from, to) }] : [])) };
  }

  function highlight(name: string, ranges: Range[]) {
    if (ranges.length > 0) CSS.highlights.set(name, new Highlight(...ranges));
    else CSS.highlights.delete(name);
  }

  function paint() {
    observer.disconnect();
    clearTimeout(paintTimer);
    paintTimer = undefined;
    textChanged = false;
    roots.clear();
    painted.clear();
    strips = [];
    const byRegion = new Map<string, Mark[]>();
    const extra = new Map([pointed, shown].flatMap((mark) => (mark ? [[mark.id, mark] as const] : [])));
    const all = [...marks.filter(({ id }) => !extra.has(id)), ...extra.values()];
    for (const mark of all) byRegion.set(mark.region, [...(byRegion.get(mark.region) ?? []), mark]);
    const words = new Map<string, Range[]>();
    for (const [region, group] of byRegion) {
      const groupRoots = host.rootsOf(region);
      roots.set(region, groupRoots);
      for (const root of groupRoots) {
        if (root instanceof ShadowRoot) observer.observe(root, changes);
        const page = readText(root);
        for (const { id, color, ...passage } of group) {
          const found = locate(passage, page);
          if (!found) continue;
          const range = rangeOf(page, ...found);
          painted.set(id, [...(painted.get(id) ?? []), range]);
          const { whole, parts } = linesOf(page, root, ...found);
          for (const part of parts) strips.push({ id, color, whole, ...part, top: 0, height: 0, outset: 0 });
          if (!whole) words.set(color, [...(words.get(color) ?? []), range]);
        }
      }
    }
    if (roots.size || target) observer.observe(document.body, changes);
    updateSheets();
    for (const color of Object.keys(RGB)) highlight(markName(color), words.get(color) ?? []);
    paintLines();
    paintHovered();
    refresh();
  }

  const tintOf = ({ id }: Strip) => (isLit(id) ? HOVERED_TINT : TINT);

  function outsetOf(line: HTMLElement): number {
    if (line.tagName === "TR" || parseFloat(getComputedStyle(line).paddingLeft) >= ROOMY) return 0;
    // The bullet or number of a list item stays between the bar and the text.
    const edge = line.tagName === "LI" ? line.parentElement! : line;
    return line.getBoundingClientRect().left - edge.getBoundingClientRect().left + GUTTER;
  }

  /** The strips of one line as background layers. */
  function backgroundOf(group: Strip[]) {
    const layers = group.flatMap((strip) => {
      const { color, whole, top, height } = strip;
      const layer = (alpha: number, width: string) => ({
        image: `linear-gradient(rgb(${RGB[color]} / ${alpha}) 0 0)`,
        size: `${width} ${height}px`,
        position: `0 ${top}px`,
      });
      return whole ? [layer(1, `${BAR}px`), layer(tintOf(strip), "100%")] : [layer(1, `${BAR}px`)];
    });
    const list = (key: "image" | "size" | "position") => layers.map((layer) => layer[key]).join(", ");
    return { image: list("image"), size: list("size"), position: list("position") };
  }

  /** The strips of one line as a border image. There is one per line, so a mark on the whole line stands for the others. */
  function borderImageOf(group: Strip[], height: number, outset: number) {
    const whole = group.find((strip) => strip.whole);
    if (whole) {
      const rgb = RGB[whole.color];
      // A negative length, even by a rounding error, would undo the whole image.
      const below = Math.max(0, height - whole.top - whole.height);
      const image = `linear-gradient(90deg, rgb(${rgb}) ${BAR}px, rgb(${rgb} / ${tintOf(whole)}) 0)`;
      return `${image} 0 0 0 ${BAR} fill / ${whole.top}px 0 ${below}px ${BAR}px / 0 0 0 ${outset}px`;
    }
    const stops = [...group]
      .sort((a, b) => a.top - b.top)
      .map(({ color, top, height }) => `#0000 ${top}px, rgb(${RGB[color]}) 0 ${top + height}px, #0000 0`);
    return `linear-gradient(${stops.join(", ")}) 0 0 0 ${BAR} / 0 0 0 ${BAR}px / 0 0 0 ${outset}px`;
  }

  function paintLines() {
    const byLine = new Map<HTMLElement, Strip[]>();
    for (const strip of strips) byLine.set(strip.line, [...(byLine.get(strip.line) ?? []), strip]);
    for (const line of lines) if (!byLine.has(line)) clearLine(line);
    for (const [line, group] of byLine) {
      const box = line.getBoundingClientRect();
      const outset = outsetOf(line);
      for (const strip of group) {
        strip.outset = outset;
        const rects = rectsOf(strip.range);
        if (rects.length === 0) {
          strip.top = strip.height = 0;
          continue;
        }
        const top = Math.max(box.top, Math.min(...rects.map((rect) => rect.top)) - LEADING);
        const bottom = Math.min(box.bottom, Math.max(...rects.map((rect) => rect.bottom)) + LEADING);
        strip.top = top - box.top;
        strip.height = Math.max(0, bottom - top);
      }
      line.setAttribute(LINE, outset > 0 ? "outside" : "inside");
      line.toggleAttribute(HOVERED_LINE, group.some(({ id }) => id === hovered));
      const values = outset > 0 ? { image: borderImageOf(group, box.height, outset) } : backgroundOf(group);
      for (const [key, value] of Object.entries(values)) line.style.setProperty(`--ideal-annotations-${key}`, value);
      if (lines.has(line)) continue;
      lines.add(line);
      sizes.observe(line);
    }
  }

  function clearLine(line: HTMLElement) {
    line.removeAttribute(LINE);
    line.removeAttribute(HOVERED_LINE);
    for (const key of ["image", "size", "position"]) line.style.removeProperty(`--ideal-annotations-${key}`);
    if (line.getAttribute("style") === "") line.removeAttribute("style");
    lines.delete(line);
    sizes.unobserve(line);
  }

  const sizes = new ResizeObserver(() => {
    paintLines();
    refresh();
  });

  /** Marked words get their color twice under the pointer, or when shown; for a marked line `tintOf` does it. */
  function paintHovered() {
    const words = strips.filter(({ id, whole }) => isLit(id) && !whole);
    for (const color of Object.keys(RGB)) {
      highlight(hoveredName(color), words.filter((strip) => strip.color === color).map(({ range }) => range));
    }
  }

  function setHovered(id: string | null) {
    if (id === hovered) return;
    hovered = id;
    paintLines();
    paintHovered();
  }

  /** Where an attached annotation is on screen. */
  const rangeOfMark = (id: string): Range | null => painted.get(id)?.[0] ?? null;

  /** Marks an annotation, stronger than the others, until the next press; returns where it is, when it is on screen. */
  function reveal(mark: Mark | null): Range | null {
    shown = mark;
    paint();
    return mark && rangeOfMark(mark.id);
  }

  /** Marks an annotation the same way for as long as its pill is under the pointer. */
  function point(mark: Mark | null) {
    if (!mark && !pointed) return;
    pointed = mark;
    paint();
  }

  function paintHeld() {
    updateSheets();
    highlight(FOCUS, held ? [held] : []);
  }

  /** A hovered line needs its quote and occurrence only when a button is pressed. */
  type ButtonTarget = Omit<Target, "passage"> & { passage: Passage | null };

  /** The attached annotation this target stands for. */
  function markOf({ id, region, passage, range }: ButtonTarget): Mark | undefined {
    if (!passage) {
      // Right of a table the pointer misses the highlight. Match only an entire single row.
      const row = strips.find((strip) => strip.whole && strip.line === range.startContainer &&
        painted.get(strip.id)?.some((marked) => sameRange(marked, strip.range)));
      return row && marks.find((mark) => mark.id === row.id && mark.region === region.key);
    }
    const isHere = (mark: Mark) =>
      mark.line
        ? painted.get(mark.id)?.some((marked) => sameRange(marked, range))
        : mark.quote === passage.quote && mark.occurrence === passage.occurrence;
    return marks.find((mark) => mark.id === id) ?? marks.find((mark) => mark.region === region.key && isHere(mark));
  }

  /** The mark at a point; marked words win over the marked line they are in. */
  function markAt(root: Node, x: number, y: number): { id: string; range: Range; whole: boolean } | null {
    if (!painted.size) return null;
    const hits = [...painted].flatMap(([id, ranges]) => {
      const range = ranges.find((candidate) => root.contains(candidate.startContainer) &&
        rectsOf(candidate).some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom),
      );
      return range ? [{ id, range, whole: strips.some((strip) => strip.id === id && strip.whole) }] : [];
    });
    if (hits.length > 0) return hits.find(({ whole }) => !whole) ?? hits[0]!;
    // The bar, and all of a line marked as a whole, belong to the mark too.
    const strip = strips.find(({ line, whole, top, height, outset }) => {
      if (!root.contains(line)) return false;
      const box = line.getBoundingClientRect();
      const left = box.left - outset;
      const right = whole ? box.right : left + GUTTER;
      return x >= left && x <= right && y >= box.top + top && y <= box.top + top + height;
    });
    if (!strip) return null;
    const { id, line, whole } = strip;
    // None when the text has changed since the mark was painted.
    const range = painted.get(id)?.find((range) => range.intersectsNode(line));
    return range ? { id, whole, range } : null;
  }

  // ---- the buttons -----------------------------------------------------------

  const layer = document.createElement(LAYER_TAG);
  layer.style.cssText = `position:fixed;inset:0;z-index:${host.zIndex};pointer-events:none`;
  const shadow = layer.attachShadow({ mode: "closed" });
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all: initial }
    .bar {
      position: fixed; display: flex; flex-wrap: wrap; width: max-content; gap: 1px; padding: 2px; pointer-events: auto; box-sizing: border-box;
      background: ${host.theme.surface}; color: ${host.theme.muted};
      border: 1px solid ${host.theme.border}; border-radius: 8px; box-shadow: 0 4px 16px rgb(0 0 0 / 0.2);
      font: 14px/1 system-ui, sans-serif;
    }
    .bar[hidden] { display: none }
    .bar button {
      all: unset; box-sizing: border-box; display: grid; place-items: center; min-width: 28px; height: 26px;
      padding: 0 6px; border-radius: 6px; cursor: pointer;
    }
    .bar button:enabled:hover { background: ${host.theme.hover}; color: ${host.theme.text} }
    .bar button:disabled { opacity: 0.4; cursor: not-allowed }
    .bar button:focus-visible { outline: 2px solid ${host.theme.muted} }
    .bar button[aria-pressed="true"] { color: rgb(var(--color)); background: rgb(var(--color) / 0.16) }
    .bar button[hidden] { display: none }
    .bar svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round }
    @media (pointer: coarse) { .bar button { min-width: 40px; height: 40px } }
  `);
  shadow.adoptedStyleSheets = [styles];
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Annotate this passage");
  bar.hidden = true;
  shadow.append(bar);
  document.body.append(layer);

  let replies: ReplyButton[] = [];
  let target: ButtonTarget | null = null;
  /** Text is selected, so hovering shows nothing. */
  let selected = false;
  /** The buttons came up with a tap. */
  let tapped = false;
  /**
   * Where the pointer met the target, from the start of its text: the buttons go there when the target is
   * selected or is part of a line. Null for a whole line, which has them on the right.
   */
  let near: Point | null = null;
  /** Where the pointer last was on the target. */
  let from = { x: 0, y: 0 };

  /** Brings one button up to date with the mark on the target. */
  type Update = (mark: Mark | undefined) => void;
  let updates: Update[] = [];

  const hasComment = ({ comment, images }: Mark) => comment !== "" || images.length > 0;

  const accepts = (event: Event) => event.isTrusted || !host.trustedOnly;

  /** Keyboard activation has no pointer. Measure the button before the menu closes. */
  function buttonPoint(event: MouseEvent, button: Element): Point {
    if (event.detail || event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
    const box = button.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  /** Keep the microphone and Add button near the click as the passage scrolls. */
  function comment(target: Target, { x, y }: Point) {
    const start = rectsOf(target.range)[0];
    host.onComment(target, (width) => {
      const range = target.id && target.range.collapsed ? rangeOfMark(target.id) : target.range;
      const now = range && rectsOf(range)[0];
      const dx = start && now ? now.left - start.left : 0;
      const dy = start && now ? now.top - start.top : 0;
      // The controls are about 24px from the right edge. Leave room around the pointer.
      return new DOMRect(x + dx - width + 24, y + dy - 6, width, 12);
    });
  }

  type ButtonAction = (target: Target, at: Point) => void;
  function addButton(icon: string[], label: string, run: ButtonAction) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    for (const d of icon) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    button.append(svg);
    // Keeps the selection and the focus where they are.
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      if (!accepts(event)) return;
      const at = buttonPoint(event, button);
      act((target) => run(target, at));
    });
    bar.append(button);
    return button;
  }

  /** A button that stays pressed while the target has what it adds. */
  function addToggle(icon: string[], label: string, color: Color, pressed: (mark: Mark) => boolean, run: ButtonAction) {
    const button = addButton(icon, label, run);
    button.style.setProperty("--color", RGB[color]);
    updates.push((mark) => button.setAttribute("aria-pressed", String(!!mark && pressed(mark))));
    return button;
  }

  /** Runs a button for the current target, saying which annotation it already has. */
  function act(run: (target: Target) => void) {
    if (!target) return;
    const passage = target.passage ?? passageOf(target.range, target.region.root);
    if (!passage) return hide();
    const acted = { ...target, passage };
    acted.id = markOf(acted)?.id ?? null;
    if (selected) {
      // The passage is captured; clearing the selection also closes bb's own menu over it.
      selection()?.removeAllRanges();
      hide();
    }
    // After a tap there is no pointer to leave the line and take the buttons away.
    if (tapped) hide();
    use(acted, run);
  }

  function use(target: Target, run: (target: Target) => void) {
    if (target.passage.quote.length > host.maxQuote) host.onTooLong();
    else run(target);
  }

  function drawButtons() {
    bar.replaceChildren();
    updates = [];
    for (const { icon, name, color } of replies) {
      const button = addToggle(icon, name, color, (mark) => mark.reply === name, (acted) => host.onReply(acted, name));
      updates.push((mark) => {
        const disabled = !!mark && hasComment(mark);
        if (button.disabled === disabled) return;
        button.disabled = disabled;
        button.title = disabled ? "Delete the comment first to use a quick reply." : name;
      });
    }
    addToggle(host.comment.icon, "Comment", host.comment.color, hasComment, comment);
    const sideChat = addButton(host.sideChat.icon, "Ask in side chat", host.onSideChat);
    updates.push(() => (sideChat.hidden = !selected || !target?.region.sideChat));
    refresh();
  }

  /** Brings the pressed states and the position up to date. */
  function refresh() {
    const mark = target ? markOf(target) : undefined;
    for (const update of updates) update(mark);
    if (target && (!target.region.root.isConnected || target.range.collapsed)) hide();
    place();
  }

  function show(next: ButtonTarget, options: { selected: boolean; tapped: boolean; at: Point | null }) {
    stay();
    if (!target && !roots.size) observer.observe(document.body, changes);
    target = next;
    selected = options.selected;
    tapped = options.tapped;
    const start = options.at && rectsOf(next.range)[0];
    near = options.at && start ? { x: options.at.x - start.left, y: options.at.y - start.top } : null;
    bar.hidden = false;
    if (selected) host.onSelectionBar?.(true);
    refresh();
  }

  function hide() {
    stay();
    if (!roots.size) observer.disconnect();
    if (selected && target) host.onSelectionBar?.(false);
    target = null;
    selected = false;
    tapped = false;
    bar.hidden = true;
  }

  /** The buttons for a line or mark under the pointer or finger. */
  function showAt(next: ButtonTarget & { part: boolean }, point: Point, tapped: boolean) {
    // Without lines, as on web pages, there is no column of text to be right of.
    show(next, { selected: false, tapped, at: next.part || !next.region.lines ? point : null });
  }

  /** Cancels a pending `hide` or switch to another target. */
  function stay() {
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
  }

  /** The visible box of the nearest scroll area around a node. */
  function clipOf(node: Node): DOMRect {
    // Unlike `innerWidth`, the layer ends where the page's scrollbar starts, which is drawn over everything.
    const { clientWidth: right, clientHeight: bottom } = layer;
    let element = node instanceof Element ? node : node.parentElement;
    while (element) {
      if (/auto|scroll/.test(getComputedStyle(element).overflowY)) {
        const box = element.getBoundingClientRect();
        const top = Math.max(0, box.top);
        const left = Math.max(0, box.left);
        return new DOMRect(left, top, Math.min(right, box.right) - left, Math.min(bottom, box.bottom) - top);
      }
      const root: Node = element.getRootNode();
      element = element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    return new DOMRect(0, 0, right, bottom);
  }

  /** Where to put a box of this size next to a point of a range, which is given from the start of its text. */
  function beside(range: Range, point: Point, { width, height }: { width: number; height: number }) {
    const rects = rectsOf(range);
    const [first, last] = [rects[0], rects.at(-1)];
    if (!first || !last) return null;
    const clip = clipOf(range.startContainer);
    const [x, y] = [first.left + point.x, first.top + point.y];
    const distance = (rect: DOMRect) => Math.max(rect.top - y, y - rect.bottom, 0);
    const row = rects.reduce((best, rect) => (distance(rect) < distance(best) ? rect : best));
    // Clear of the text, and of a pointer that went past it.
    const [above, below] = [Math.min(row.top, y - 6) - height - 6, Math.max(row.bottom, y + 6) + 6];
    // Under the pointer, or over it when the text goes on below.
    let top = row === first && last.top >= first.bottom ? above : below;
    if (top < clip.top) top = below;
    else if (top + height > clip.bottom) top = above;
    return { left: Math.max(clip.left + EDGE, Math.min(x - width / 2, clip.right - width - EDGE)), top };
  }

  function place() {
    if (!target || bar.hidden) return;
    const rects = rectsOf(target.range);
    const clip = clipOf(target.range.startContainer);
    const first = rects[0];
    const last = rects.at(-1);
    if (!first || !last || last.bottom < clip.top || first.top > clip.bottom) return hide();
    bar.style.maxWidth = `${clip.width - 2 * EDGE}px`;
    const width = bar.offsetWidth;
    const height = bar.offsetHeight;
    let left: number;
    let top: number;

    if (near) ({ left, top } = beside(target.range, near, { width, height })!);
    else {
      // Right of the column of text, as far as the pane goes: the same place for every line.
      const column = target.region.root as Element;
      left = Math.min(column.getBoundingClientRect().right + 8, clipOf(column).right - width - EDGE);
      top = first.top + first.height / 2 - height / 2;
      // Over a line that is so long that the buttons would cover its end.
      if (rects.some((rect) => rect.right > left && rect.top < top + height && rect.bottom > top)) {
        top = first.top - height < clip.top ? last.bottom : first.top - height;
      }
    }
    top = Math.max(clip.top + EDGE, Math.min(top, clip.bottom - height - EDGE));
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  }

  // ---- following the user ----------------------------------------------------

  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  let selectionTimer: ReturnType<typeof setTimeout> | undefined;
  let paintTimer: ReturnType<typeof setTimeout> | undefined;
  let pressed = false;
  /** The last press was not made with a mouse, so no hover came before it. */
  let touch = false;
  /** The last press was made while text was selected, and a tap then only drops the selection. */
  let dropsSelection = false;
  /** Where the user last pressed; a selection inside a shadow root is only readable from that root. */
  let lastTree: WeakRef<ShadowRoot> | undefined;

  const nodeAt = (event: Event) => event.composedPath()[0] as Node;

  function selection(): Selection | null {
    const root = lastTree?.deref();
    // Chromium only; elsewhere the document's selection reports the shadow host.
    const inside = root instanceof ShadowRoot && "getSelection" in root ? (root.getSelection as () => Selection | null)() : null;
    return inside && !inside.isCollapsed ? inside : document.getSelection();
  }

  function selectedTarget(): Target | null {
    const current = selection();
    if (!current || current.isCollapsed || current.rangeCount === 0) return null;
    const range = current.getRangeAt(0);
    // A selection can start in the space above a text, or end in the one below.
    const region = host.regionOf(range.startContainer) ?? host.regionOf(range.endContainer);
    if (!region) return null;
    const page = readText(region.root);
    const passage = passageIn(range, page);
    if (!passage) return null;
    const [first, last] = locate(passage, page)!;
    const context = contextOf(page, region.root, first, last);
    const target = { region, passage, context, range: rangeOf(page, first, last), id: null };
    return { ...target, id: markOf(target)?.id ?? null };
  }

  /** Runs something for the selected text; false when none is selected. */
  function withSelection(run: (target: Target) => void): boolean {
    const target = selectedTarget();
    if (target) use(target, run);
    return target !== null;
  }

  /** `at`: where the pointer was let go; the end of the text for a selection made with the keyboard. */
  function followSelection(at?: Point) {
    const next = selectedTarget();
    if (next && selected && onTarget(next)) return;
    if (next && !next.region.hostMenu) {
      const end = rectsOf(next.range).at(-1);
      show(next, { selected: true, tapped: false, at: at ?? (end ? { x: end.right, y: end.bottom } : null) });
    } else if (next || selected) {
      hide();
      selected = !!next;
    }
  }

  /** The mark or line under the pointer or finger. */
  function pointedTarget(event: MouseEvent): (ButtonTarget & { part: boolean }) | null {
    const pointed = nodeAt(event);
    const node = host.hoverNode ? host.hoverNode(pointed, event) : pointed;
    const region = host.regionOf(node);
    if (!region) return null;
    const hit = markAt(region.root, event.clientX, event.clientY);
    const mark = hit && marks.find(({ id }) => id === hit.id);
    if (mark) return { region, passage: mark, context: null, range: hit.range, id: mark.id, part: !hit.whole };
    const range = region.lines ? lineAt(node, region.root) : null;
    if (!range || !range.toString().trim()) return null;
    return { region, passage: null, context: null, range, id: null, part: false };
  }

  const sameRange = (a: Range, b: Range) =>
    a.startContainer === b.startContainer && a.startOffset === b.startOffset &&
    a.endContainer === b.endContainer && a.endOffset === b.endOffset;

  const onTarget = ({ region, range }: ButtonTarget) =>
    target?.region.key === region.key && sameRange(target.range, range);

  /** Between the target and its buttons, where the pointer may cross other text. */
  function reaching({ clientX, clientY }: PointerEvent): boolean {
    if (!target) return false;
    const box = bar.getBoundingClientRect();
    return (
      clientX >= Math.min(from.x, box.left) - EDGE &&
      clientX <= Math.max(from.x, box.right) + EDGE &&
      clientY >= Math.min(from.y, box.top) - EDGE &&
      clientY <= Math.max(from.y, box.bottom) + EDGE
    );
  }

  function onPointerMove(event: PointerEvent) {
    if (pressed || selected || held) return setHovered(null);
    if (event.composedPath().includes(layer)) return stay();
    const next = pointedTarget(event);
    setHovered(next?.id ?? null);
    const point = { x: event.clientX, y: event.clientY };
    if (next && onTarget(next)) {
      from = point;
      return stay();
    }
    const leave = () => {
      if (!next) return hide();
      from = point;
      showAt(next, point, false);
    };
    if (reaching(event)) {
      stay();
      leaveTimer = setTimeout(leave, REACH_DELAY);
    } else if (next) leave();
    else if (target) leaveTimer ??= setTimeout(hide, HIDE_DELAY);
  }

  function onPointerDown(event: PointerEvent) {
    if (shown) reveal(null);
    if (event.composedPath().includes(layer)) return;
    const root = nodeAt(event).getRootNode();
    lastTree = root instanceof ShadowRoot ? new WeakRef(root) : undefined;
    pressed = true;
    touch = event.pointerType !== "mouse";
    dropsSelection = selected;
    // A finger may be about to scroll: only a tap puts away the buttons that a tap brought up.
    if (!tapped || !touch) hide();
  }

  function onPointerUp({ clientX, clientY }: PointerEvent) {
    pressed = false;
    // The browser settles the selection after this event.
    setTimeout(() => followSelection({ x: clientX, y: clientY }));
  }

  function onSelectionChange() {
    if (pressed) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => followSelection(), 200);
  }

  /** A tap stands in for hovering: it brings up the buttons, and the next one there or elsewhere puts them away. */
  function onTap(event: MouseEvent, onControl: boolean) {
    const next = onControl || dropsSelection || held ? null : pointedTarget(event);
    if (next && !onTarget(next)) showAt(next, { x: event.clientX, y: event.clientY }, true);
    else hide();
  }

  function onClick(event: MouseEvent) {
    if (!accepts(event) || event.button !== 0) return;
    if (event.composedPath().includes(layer) || selection()?.isCollapsed === false) return;
    const node = nodeAt(event);
    const onControl = node instanceof Element && node.closest(CONTROLS) !== null;
    if (touch) return onTap(event, onControl);
    if (onControl || painted.size === 0) return;
    const region = host.regionOf(node);
    const hit = region && markAt(region.root, event.clientX, event.clientY);
    const mark = hit && marks.find(({ id }) => id === hit.id);
    if (!mark) return;
    // A quick reply has nothing to edit, so a click takes it back.
    const target = { region, passage: mark, context: null, range: hit.range, id: hit.id };
    if (hasComment(mark)) comment(target, { x: event.clientX, y: event.clientY });
    else host.onRemove(target);
  }

  let placing = 0;
  function onScroll() {
    if (!target) return;
    cancelAnimationFrame(placing);
    placing = requestAnimationFrame(place);
  }

  const changes = { childList: true, subtree: true, characterData: true };
  // A region can be mounted twice, or disappear and come back as the user scrolls.
  function rootsChanged() {
    for (const [key, previous] of roots) {
      const current = host.rootsOf(key);
      if (current.length !== previous.length || current.some((root, i) => root !== previous[i])) return true;
    }
    return false;
  }
  let textChanged = false;
  const observer = new MutationObserver((records) => {
    for (const group of roots.values()) {
      if (textChanged) break;
      textChanged = group.some((root) => records.some(({ target }) => root.contains(target)));
    }
    if (paintTimer !== undefined) return;
    paintTimer = setTimeout(() => {
      paintTimer = undefined;
      if (textChanged || rootsChanged()) paint();
      else if (target) refresh();
    }, REPAINT_DELAY);
  });

  const stop = new AbortController();
  const listen = { capture: true, passive: true, signal: stop.signal };
  document.addEventListener("pointermove", onPointerMove, listen);
  document.documentElement.addEventListener("pointerleave", () => setHovered(null), { signal: stop.signal });
  document.addEventListener("pointerdown", onPointerDown, listen);
  document.addEventListener("pointerup", onPointerUp, listen);
  document.addEventListener("pointercancel", onPointerUp, listen);
  document.addEventListener("selectionchange", onSelectionChange, listen);
  document.addEventListener("click", onClick, listen);
  document.addEventListener("scroll", onScroll, listen);
  window.addEventListener("resize", onScroll, listen);

  drawButtons();

  return {
    /** The shadow root of the floating layer, for a host that draws more in it. */
    layer: shadow,
    passageOf,
    lineAt,
    withSelection,
    commentSelection(event: MouseEvent, button: Element) {
      const at = buttonPoint(event, button);
      return withSelection((target) => {
        selection()?.removeAllRanges();
        comment(target, at);
      });
    },
    beside,
    /** The passage as a range in the given text, or null when it is not there. */
    find(passage: Passage, root: Node): Range | null {
      const page = readText(root);
      const found = locate(passage, page);
      return found && rangeOf(page, ...found);
    },
    setReplies(next: ReplyButton[]) {
      replies = next;
      drawButtons();
    },
    setMarks(next: Mark[]) {
      // Typing in a composer and opening unrelated tooltips also produce fresh arrays.
      // A changed reply or comment can update the buttons without locating the text again.
      const sameHighlights = next.length === marks.length && next.every((mark, index) => {
        const old = marks[index]!;
        return mark.id === old.id && mark.region === old.region && mark.color === old.color &&
          mark.quote === old.quote && mark.occurrence === old.occurrence &&
          mark.line?.number === old.line?.number && mark.line?.before === old.line?.before;
      });
      marks = next;
      if (!sameHighlights) paint();
      else if (target) refresh();
    },
    /** Keeps a passage emphasized, and the buttons away, while its comment is open. */
    hold(range: Range | null) {
      held = range;
      if (held) hide();
      paintHeld();
    },
    reveal,
    point,
    rangeOfMark,
    dispose() {
      stop.abort();
      observer.disconnect();
      sizes.disconnect();
      for (const line of [...lines]) clearLine(line);
      cancelAnimationFrame(placing);
      for (const timer of [leaveTimer, selectionTimer, paintTimer]) clearTimeout(timer);
      for (const color of Object.keys(RGB)) {
        CSS.highlights.delete(markName(color));
        CSS.highlights.delete(hoveredName(color));
      }
      CSS.highlights.delete(FOCUS);
      for (const tree of trees) tree.adoptedStyleSheets = tree.adoptedStyleSheets.filter((other) => other !== sheet);
      layer.remove();
    },
  };
}
