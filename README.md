# Ideal Annotations

A [bb](https://getbb.app) plugin. React to any passage with a quick reply or a comment. Each one becomes a pill in the message
box, so you can collect several, type or dictate the rest, and send it all as one message.

## Install

```sh
bb plugin install https://github.com/idealatom/bb-plugin-ideal-annotations
```

It replaces [Inline Comments](https://github.com/qwadrox/bb-plugin-inline-comments) and
[Quick Reply](https://github.com/mturilin/bb-plugin-quick-reply). Disable both: they put their buttons in the same places and
take over the same "Add to chat" button.

## Use

- Hover a line, list item, table row or code block in a reply or an open Markdown file, and the buttons appear on the right:
  Agree, Disagree, Explain and Comment. They stay in one column, so they do not jump from line to line.
- Or select any text, even one word:
  - In a chat, bb opens its own menu, which the plugin moves next to the pointer. The quick replies are the icons at its start.
    Add to chat in the same menu opens a comment on the selection.
  - In files, diffs and Browser pages, the plugin shows its own buttons next to the pointer. There is one more: Ask in side
    chat, which opens bb's side chat about the selection.
- The passage gets a bar on its left in the reply's color, without moving the text, and a pill with the reply's icon and the
  quote appears in the message box. Press another reply to change it.
- A comment can have up to 10 images: paste them, drop them on the form, or press its image button.
- To comment on what a page in the Browser looks like, press the camera in the Browser's toolbar and drag out an area. The
  comment form opens with a screenshot of it. Esc cancels.
- A marked passage gets brighter under the pointer when a click on it will do something. Click a passage with a quick reply to
  take the reply back. The cross on its pill, or deleting the pill, does the same. Undo
  brings both back.
- Click a commented passage or its pill to edit the comment. Clicking the pill of a quick reply shows its passage. Hover a pill
  to see the quote and the reply.

| Where | Hover | Select |
| --- | --- | --- |
| Agent replies, side chats, split panes | yes | yes |
| Markdown files in the side panel | yes | yes |
| Source files, Raw view, Diff tab | | yes |
| Pages in the Browser tab (bb Desktop) | | yes |

The agent receives the exact quote, where it is from (conversation, file and lines, diff, or page URL) and your reply. If you
marked only part of a line, it also gets the text around it. Images come with the comment they belong to.

## Quick replies

Settings → Plugins → Ideal Annotations has a table of them. Add, change or delete replies there, or drag them
into another order, then press Save. The buttons follow that order.

| Column | What it is |
| --- | --- |
| Icon | One of 48 icons |
| Name | Shown when you hover the button |
| What the agent gets | The text sent with the quote, such as "Run the release skill and ship this version." |
| Color | Green, red, amber, violet, blue or gray, for the button, the mark and the pill |

You start with Agree (green), Disagree (red) and Explain (violet), and can have up to 8. The comment button is always there and
is amber.

## How it works

- `lib/annotator.ts` finds passages, draws the marks and shows the buttons. A mark is a border image that reaches
  out to the left of the line, or a background where the line's padding has room for the bar. Neither takes space, so the text
  stays put; but a line with a border of its own does not show it while marked. Words inside a line are tinted with the CSS
  Custom Highlight API. The same code runs in bb's window and inside Browser pages.
- `app.tsx` adds the quick replies to bb's selection menu in chats. Plugins cannot add to that menu over Markdown files, where
  it holds only Add to chat, so it is hidden there while the plugin's own buttons show.
- `lib/app-host.ts` knows where text is in bb's window. bb has no API for that, so it reads bb's DOM (seen on bb 0.52). If bb
  changes it, the buttons stop appearing there.
- `lib/selection-menu.ts` keeps bb's selection menu next to the pointer. bb has no setting for that, so it overrides the menu's
  position with a style.
- `lib/images.ts` uploads images as attachments of the project, like images in the message box, and takes the screenshots.
- `lib/page-card.ts` is the comment form and the area picker inside a Browser page, where bb's own form cannot be drawn.
- `lib/pills.ts` gives a pill its icon, color and cross. bb writes the icon's name on the pill, so the name says the color too.
- `server.ts` stores the annotations and turns each pill into context for the agent when the message is sent. For a side chat it
  calls bb's Side chat plugin and adds that plugin's tab to the thread's side panel.

## Development

```sh
npm install
npm test
npm run typecheck
bb plugin install .
bb plugin dev
```

## Credits

The idea comes from Inline Comments by qwadrox and Quick Reply by mturilin. The comment card is adapted from Inline Comments
(WTFPL). No code is taken from Quick Reply. Icons are from [Lucide](https://lucide.dev) (ISC).

## License

[MIT](LICENSE)
