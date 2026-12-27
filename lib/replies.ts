// The quick replies: what they can be, and what they are until the user changes them.
import * as z from "zod/mini";
import { ICONS, type IconName } from "./icons";
import type { Color, ReplyButton } from "./types";

/** "red green blue", for CSS. */
export const COLORS: Record<Color, string> = {
  green: "34 197 94",
  red: "239 68 68",
  amber: "234 179 8",
  violet: "139 92 246",
  blue: "59 130 246",
  gray: "148 163 184",
};
export const COMMENT_COLOR = "amber" satisfies Color;

const keysOf = <Key extends string>(record: Record<Key, unknown>) => Object.keys(record) as [Key, ...Key[]];
export const ICON_NAMES = keysOf<IconName>(ICONS);
export const COLOR_NAMES = keysOf(COLORS);
export const colorSchema = z.enum(COLOR_NAMES);
export const iconSchema = z.enum(ICON_NAMES);

/** bb's selection menu takes a fixed number of plugin buttons; see app.tsx. */
export const MAX_REPLIES = 8;

const replySchema = z.object({
  icon: iconSchema,
  name: z.string().check(z.trim(), z.minLength(1, "Every quick reply needs a name."), z.maxLength(40, "A name can have up to 40 characters.")),
  /** What the agent reads. */
  text: z.string().check(z.trim(), z.minLength(1, "Every quick reply needs the text the agent gets."), z.maxLength(4000, "The text is too long.")),
  color: colorSchema,
});
export type QuickReply = z.infer<typeof replySchema>;

export const repliesSchema = z.array(replySchema).check(
  z.maxLength(MAX_REPLIES),
  // The name is how a passage knows which of the buttons is pressed.
  z.refine((replies) => new Set(replies.map(({ name }) => name)).size === replies.length, "Two quick replies have the same name."),
);

export const DEFAULT_REPLIES: QuickReply[] = [
  { icon: "thumbs-up", name: "Agree", text: "Agreed", color: "green" },
  { icon: "thumbs-down", name: "Disagree", text: "Disagreed", color: "red" },
  { icon: "circle-question-mark", name: "Explain", text: "Please explain this in more detail", color: "violet" },
];

export const buttonOf = ({ name, color, icon }: QuickReply): ReplyButton => ({ name, color, icon: ICONS[icon] });
