// Annotations in a composer draft: each one is a mention pill.
import type { ComposerDraft, ComposerMention, PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { pillIcon } from "./pills";
import { MENTION_PROVIDER, type Annotation } from "./schema";

declare const __BB_PLUGIN_ID__: string;

const LABEL_LENGTH = 44;

/** The quote, or the page a screenshot is of; the icon says the rest. */
function pillLabel({ quote, source }: Annotation): string {
  const label = (source.kind === "screenshot" ? source.title || source.url : quote).replace(/\s+/g, " ").trim();
  return label.length > LABEL_LENGTH ? `${label.slice(0, LABEL_LENGTH - 1).trimEnd()}…` : label;
}

const isAnnotation = (mention: ComposerMention): mention is Extract<ComposerMention, { kind: "plugin" }> =>
  mention.kind === "plugin" && mention.provider === MENTION_PROVIDER && mention.pluginId === __BB_PLUGIN_ID__;

/** Ids of the annotations attached to a draft, in the order they appear. */
export function attachedIds(composer: PluginComposerApi): string[] {
  return composer.draft.mentions.filter(isAnnotation).map((mention) => mention.id);
}

/** Replaces the characters `from`..`to` of a draft and moves the pills after them. */
function splice(draft: ComposerDraft, from: number, to: number, text: string, pill?: ComposerMention): ComposerDraft {
  const shift = text.length - (to - from);
  return {
    ...draft,
    text: draft.text.slice(0, from) + text + draft.text.slice(to),
    mentions: [
      ...draft.mentions.filter((mention) => mention.to <= from),
      ...(pill ? [pill] : []),
      ...draft.mentions
        .filter((mention) => mention.from >= to)
        .map((mention) => ({ ...mention, from: mention.from + shift, to: mention.to + shift })),
    ],
  };
}

/** The draft as it is now: `composer.draft` is from when the composer was last drawn. */
function currentDraft(composer: PluginComposerApi): ComposerDraft {
  let current: ComposerDraft = composer.draft;
  composer.replace((draft) => (current = draft));
  return current;
}

export const isAttached = (composer: PluginComposerApi, id: string) =>
  currentDraft(composer).mentions.some((mention) => isAnnotation(mention) && mention.id === id);

/** Adds the annotation's pill at the end of the draft, or updates the one already there. */
export function attach(composer: PluginComposerApi, annotation: Annotation) {
  const label = pillLabel(annotation);
  const icon = pillIcon(annotation);
  const { text, mentions } = currentDraft(composer);
  const existing = mentions.find((mention) => isAnnotation(mention) && mention.id === annotation.id);
  if (existing) {
    composer.replace((draft) => {
      const pill = draft.mentions.filter(isAnnotation).find(({ id }) => id === annotation.id);
      if (!pill || (pill.label === label && pill.icon === icon)) return draft;
      const text = draft.text.slice(pill.from, pill.to).replace(pill.label, () => label);
      return splice(draft, pill.from, pill.to, text, { ...pill, label, icon, to: pill.from + text.length });
    });
    return;
  }
  // `insert` places the pill; its own range is not used.
  const pill: ComposerMention = {
    kind: "plugin", pluginId: __BB_PLUGIN_ID__, provider: MENTION_PROVIDER, id: annotation.id, label, icon, from: 0, to: 0,
  };
  composer.insert([...(text && !/\s$/.test(text) ? [" "] : []), pill, " "], { at: "end" });
}

/** Removes the annotation's pill and the space that followed it. */
export function detach(composer: PluginComposerApi, id: string) {
  composer.replace((draft) => {
    const pill = draft.mentions.find((mention) => isAnnotation(mention) && mention.id === id);
    if (!pill) return draft;
    return splice(draft, pill.from, draft.text[pill.to] === " " ? pill.to + 1 : pill.to, "");
  });
}
