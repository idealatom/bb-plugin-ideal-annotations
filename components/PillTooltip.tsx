import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Annotation, Source } from "@/lib/schema";
import { CommentImages } from "./CommentImages";

const MARGIN = 8;

function sourceLabel(source: Source): string {
  switch (source.kind) {
    case "message":
      return "Thread";
    case "file": {
      const [first, last] = source.lines ?? [];
      const lines = first === undefined ? "" : first === last ? `:${first}` : `:${first}–${last}`;
      return `File · ${source.path}${lines}`;
    }
    case "diff":
      return `Diff · ${source.path}`;
    case "tab":
      return `Tab · ${source.title}`;
    case "page":
    case "screenshot": {
      const kind = source.kind === "page" ? "Browser" : "Screenshot";
      return source.title ? `${kind} · ${source.title}` : kind;
    }
  }
}

/** Where an annotation is from and what it says, in the composer or in a sent message. */
export function PillTooltip({ annotation, pill }: { annotation: Annotation; pill: Element }) {
  const { source } = annotation;
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    const anchor = pill.getBoundingClientRect();
    const { width, height } = ref.current!.getBoundingClientRect();
    const above = anchor.top - MARGIN - height;
    setStyle({
      top: above >= MARGIN ? above : anchor.bottom + MARGIN,
      left: Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - width - MARGIN)),
    });
  }, [pill, annotation]);

  return (
    <div
      ref={ref}
      role="tooltip"
      style={style}
      className="pointer-events-none fixed z-50 w-max max-w-[min(28rem,calc(100vw-1rem))] rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
    >
      <div className="text-xs leading-4 [overflow-wrap:anywhere]">
        <p className="line-clamp-3 font-medium">{sourceLabel(source)}</p>
        {(source.kind === "page" || source.kind === "screenshot") && (
          <p className="line-clamp-2 text-muted-foreground">{source.url}</p>
        )}
      </div>
      {annotation.quote && (
        <p className="mt-1.5 line-clamp-3 break-words border-l-2 border-border pl-2 text-xs leading-4 text-muted-foreground">
          {annotation.quote}
        </p>
      )}
      {[annotation.reply?.text, annotation.comment].filter(Boolean).map((text) => (
        <p key={text} className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-5">
          {text}
        </p>
      ))}
      <CommentImages images={annotation.images} className="mt-2" />
    </div>
  );
}
