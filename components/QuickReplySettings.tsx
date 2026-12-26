import { useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { GRIP_ICON, ICONS } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { COLOR_NAMES, COLORS, ICON_NAMES, MAX_REPLIES, repliesSchema, type QuickReply } from "@/lib/replies";
import { useMissingReplies, useQuickReplies, useSaveReplies } from "@/lib/store";
import { PathIcon } from "./PathIcon";

type Row = QuickReply & { key: string };
const COLUMNS = "grid grid-cols-[1rem_2.25rem_minmax(0,9rem)_minmax(0,1fr)_2.25rem_2.25rem] items-start gap-2";
const rowsOf = (replies: QuickReply[]): Row[] => replies.map((reply) => ({ ...reply, key: reply.name }));

/** The table of quick replies on the plugin's settings page. */
export function QuickReplySettings() {
  const saved = useQuickReplies();
  useMissingReplies();
  const save = useSaveReplies();
  /** The table while it has changes that are not saved. */
  const [draft, setDraft] = useState<Row[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The key of the row that is being dragged. */
  const [dragged, setDragged] = useState<string | null>(null);
  if (!saved) return null;

  const rows = draft ?? rowsOf(saved);
  const change = (next: Row[]) => {
    setDraft(next);
    setProblem(null);
  };
  const edit = (key: string, patch: Partial<QuickReply>) =>
    change(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  /** Keeps a row under the pointer until it is let go. */
  function drag(event: ReactPointerEvent<HTMLElement>, key: string) {
    if (event.button !== 0) return;
    const others = [...event.currentTarget.closest("form")!.querySelectorAll<HTMLElement>("[data-row]")].filter(
      ({ dataset }) => dataset.row !== key,
    );
    const middle = (row: HTMLElement) => row.getBoundingClientRect().top + row.offsetHeight / 2;
    const stop = new AbortController();
    const drop = () => {
      stop.abort();
      setDragged(null);
    };
    const move = ({ clientY }: PointerEvent) => {
      const to = others.filter((row) => middle(row) < clientY).length;
      setDraft((current) => {
        const rows = current ?? rowsOf(saved!);
        const row = rows.find((row) => row.key === key);
        // It can have been deleted in another window.
        if (!row || rows.indexOf(row) === to) return current;
        const rest = rows.filter((other) => other !== row);
        return [...rest.slice(0, to), row, ...rest.slice(to)];
      });
    };
    // On the window: the row moves in the document, which would end a pointer capture.
    window.addEventListener("pointermove", move, { signal: stop.signal });
    window.addEventListener("pointerup", drop, { signal: stop.signal });
    window.addEventListener("pointercancel", drop, { signal: stop.signal });
    setDragged(key);
  }

  async function submit() {
    const replies = repliesSchema.safeParse(rows);
    if (!replies.success) return setProblem(replies.error.issues[0]!.message);
    if (await save(replies.data)) setDraft(null);
  }

  return (
    <form
      className={cn("space-y-3 text-sm", dragged && "cursor-grabbing select-none")}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-2 rounded-lg border border-border bg-card px-4 py-3.5">
        <div className={`${COLUMNS} text-xs text-muted-foreground`}>
          <span className="col-start-2">Icon</span>
          <span>Name</span>
          <span>What the agent gets</span>
          <span>Color</span>
        </div>
        {rows.map((row) => (
          <div key={row.key} data-row={row.key} className={cn(COLUMNS, row.key === dragged && "opacity-60")}>
            <span
              title="Drag to reorder"
              className={cn(
                "flex h-9 touch-none select-none items-center justify-center text-muted-foreground",
                dragged ? "cursor-grabbing" : "cursor-grab",
              )}
              onPointerDown={(event) => drag(event, row.key)}
            >
              <PathIcon paths={GRIP_ICON} className="size-4 shrink-0" />
            </span>
            <Picker
              label="Icon"
              value={row.icon}
              options={ICON_NAMES}
              columns="grid-cols-8"
              draw={(name) => <PathIcon paths={ICONS[name]} className="size-4" />}
              onPick={(icon) => edit(row.key, { icon })}
            />
            <Input
              aria-label="Name"
              placeholder="Name"
              autoFocus={row.name === "" && draft !== null}
              className="h-9"
              value={row.name}
              onChange={(event) => edit(row.key, { name: event.target.value })}
            />
            <Textarea
              aria-label="What the agent gets"
              placeholder="For example: run the release skill and ship this version"
              rows={1}
              className="field-sizing-content max-h-60 min-h-9 resize-none py-1.5"
              value={row.text}
              onChange={(event) => edit(row.key, { text: event.target.value })}
            />
            <Picker
              label="Color"
              value={row.color}
              options={COLOR_NAMES}
              columns="grid-cols-6"
              draw={(name) => <span className="size-4 rounded-full" style={{ background: `rgb(${COLORS[name]})` }} />}
              onPick={(color) => edit(row.key, { color })}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9 text-muted-foreground"
              aria-label={`Delete ${row.name || "quick reply"}`}
              onClick={() => change(rows.filter(({ key }) => key !== row.key))}
            >
              <Icon name="Trash2" className="size-4" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={rows.length >= MAX_REPLIES}
          onClick={() => change([...rows, { key: crypto.randomUUID(), icon: "star", name: "", text: "", color: "blue" }])}
        >
          <Icon name="Plus" className="size-3.5" />
          {rows.length < MAX_REPLIES ? "Add quick reply" : `Up to ${MAX_REPLIES} quick replies`}
        </Button>
      </div>
      <div className="flex items-center justify-end gap-2">
        {problem && (
          <p role="alert" className="mr-auto text-destructive-text">
            {problem}
          </p>
        )}
        {draft && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(null);
              setProblem(null);
            }}
          >
            Cancel
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!draft}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** A button that shows the choice and opens a grid of the others. */
function Picker<Option extends string>(props: {
  label: string;
  value: Option;
  options: Option[];
  columns: string;
  draw: (option: Option) => ReactNode;
  onPick: (option: Option) => void;
}) {
  const { label, value, options, columns, draw, onPick } = props;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon" className="size-9" aria-label={`${label}: ${value}`}>
          {draw(value)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div className={`grid gap-1 ${columns}`}>
          {options.map((option) => (
            <Button
              key={option}
              type="button"
              variant={option === value ? "secondary" : "ghost"}
              size="icon"
              className="size-8"
              aria-label={option}
              aria-pressed={option === value}
              onClick={() => {
                onPick(option);
                setOpen(false);
              }}
            >
              {draw(option)}
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
