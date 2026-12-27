// Ideal Annotations: react to any passage with a quick reply or a comment. Each
// one becomes a pill in the message box, next to whatever you type or dictate.
import { definePluginApp, experimental_MESSAGE_ACTION_GROUPS as GROUPS } from "@get-bb/plugin-sdk/app";
import { AppAnnotations, replyToSelection } from "@/components/AppAnnotations";
import { ComposerSurface } from "@/components/ComposerSurface";
import { PageAnnotations } from "@/components/PageAnnotations";
import { PathIcon } from "@/components/PathIcon";
import { QuickReplySettings } from "@/components/QuickReplySettings";
import { ReplyIcon } from "@/components/ReplyIcon";
import { pillIcons, replyIcon } from "@/lib/pills";
import { MAX_REPLIES } from "@/lib/replies";
import { useQuickReplies } from "@/lib/store";

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "annotations", component: AppAnnotations });
  app.composer.customize({
    id: "surface",
    scopes: ["thread", "new-thread"],
    banners: [{ id: "marker", chrome: "bare", component: ComposerSurface }],
  });
  app.slots.experimental_browserToolbarAction({
    id: "page",
    title: "Ideal Annotations",
    component: PageAnnotations,
  });
  for (const { id, paths, source } of pillIcons()) {
    app.experimental_icons.register({
      name: id,
      component: ({ className }) => (
        <>
          {source && <PathIcon paths={source} className={`${className ?? ""} opacity-70`} />}
          <PathIcon paths={paths} className={className} />
        </>
      ),
    });
  }
  app.slots.settingsSection({
    id: "quick-replies",
    title: "Quick replies",
    description: "The buttons next to a passage. The comment button is always there.",
    component: QuickReplySettings,
  });
  // The quick replies in bb's own menu over text selected in a chat. A
  // registration is one button, so there is one for every reply there can be.
  for (let index = 0; index < MAX_REPLIES; index++) {
    const icon = replyIcon(index);
    app.experimental_icons.register({ name: icon, component: (props) => <ReplyIcon index={index} {...props} /> });
    app.slots.messageAction({
      id: `reply-${index}`,
      title: "Quick reply",
      experimental_group: GROUPS.compose,
      experimental_order: index,
      experimental_useData: useQuickReplies,
      experimental_selectionItem({ composer, data: replies }) {
        const reply = replies?.[index];
        return composer && reply ? { label: "", icon, run: () => replyToSelection(reply.name) } : null;
      },
    });
  }
});
