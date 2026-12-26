import { ICONS } from "@/lib/icons";
import { useQuickReplies } from "@/lib/store";
import { PathIcon } from "./PathIcon";

/** A quick reply as an icon-only button in bb's selection menu; the title names it. */
export function ReplyIcon({ index, className }: { index: number; className?: string }) {
  const reply = useQuickReplies()?.[index];
  return reply ? <PathIcon paths={ICONS[reply.icon]} title={reply.name} className={className} /> : null;
}
