<div align="center">

# Ideal Annotations

**Answer your agent point by point in [bb](https://getbb.app), without retyping its points.**

</div>

Hover a line, tap it on a phone, or select some text, then press a reply. It lands in the message box as a pill. Collect as many as you need, type or dictate the rest, and send it all as one message.

![A bb thread. Two steps of the agent's answer are marked green, a table row violet and part of a sentence amber. The message box holds four matching pills and the words Start with 1 and 2 today](screenshots/chat.png)

## Install

```sh
bb plugin install https://github.com/idealatom/bb-plugin-ideal-annotations.git
```

Or find it in bb's plugin marketplace. It needs bb 0.52 or newer.

> [!NOTE]
> It replaces [Inline Comments](https://github.com/qwadrox/bb-plugin-inline-comments) and [Quick Reply](https://github.com/mturilin/bb-plugin-quick-reply). Disable both: they put their buttons in the same places.

## What you get

### Reply to a whole line, or to one word

Hover a line, list item, table row or code block, and the buttons appear on the right, always in the same column. In a chat you can also hover the empty space to the right of a table row. To pick less than a line, select it. In chats the quick replies are part of bb's own menu, next to the pointer.

![Four words of a list item are selected. bb's menu under them starts with the icons of three quick replies](screenshots/select.png)

### Comment in your own words, with images

Press the comment button, or Add to chat over a selection. Type or dictate, and paste, drop or attach up to 10 images. Add (Enter) puts the comment in the message box. Send (Ctrl+Enter or ⌘Enter) also sends the message right away, with everything else that is in the box. Click the pill or the marked text later to edit the comment.

![A comment form next to a list item, with a pasted picture of a button and the text Put it in the button itself, like this](screenshots/comment.png)

### The same buttons in documents

Works in Markdown and source files, and in the Diff tab. For text you select outside the chat there is one more button: Ask in side chat.

![A Markdown file in the side panel with two green marks, and five buttons under the selected text](screenshots/document.png)

### Point at a web page

In bb Desktop's Browser tab you can select text the same way. To comment on how something looks, press the camera, drag out an area, and write. The agent gets the picture together with your words.

![A shop page in bb's Browser. The card form is framed, and the comment form above it holds a screenshot of that area](screenshots/browser.png)

### Your own quick replies

Settings → Plugins → Ideal Annotations. Choose an icon, a name, a color and the text the agent gets. A reply can be a whole instruction, such as "Run the release skill and ship this version". Drag the rows to change the order. You can have up to 8.

![The table of quick replies in the settings: Agree, Disagree, Explain and Release, each with an icon, a text and a color](screenshots/settings.png)

## Where it works

| Where | Hover or tap a line | Select text |
| --- | :---: | :---: |
| Agent replies, side chats, split panes | ✓ | ✓ |
| Markdown files in the side panel | ✓ | ✓ |
| Source files, Raw view, Diff tab | | ✓ |
| Pages in the Browser tab (bb Desktop) | | ✓ |

On a touch screen, tap a line to get the buttons. Tap another line to move them there, or tap anywhere else to put them away. A tap on marked text brings them up too: press the lit reply to take it back, or the comment button to edit the comment. To pick less than a line, select text in a chat and use bb's menu.

## Change your mind

- Press another reply to replace the first one.
- Saving a comment replaces the quick reply on the same passage. Cancel keeps the reply. To use a quick reply again, delete the comment first.
- To take a quick reply back, click the marked text or the cross on its pill. On a touch screen, tap the marked text and press the lit reply.
- A file icon marks a file or diff, and a globe marks a web page or screenshot. Hover a pill to see the source above the quote and reply, including the file path and available line numbers or the page title and address. The passage lights up in its color at the same time if it is on screen in bb's own window; nothing scrolls.
- To see where it is from, click it, also in a message you already sent. bb goes to the message, file, diff or web page and marks the passage until your next click.
- Undo in the message box brings a removed pill back.

## What the agent gets

The exact quote, where it is from (this conversation, file and lines, diff, or page address), and either your quick reply or your comment with its images. If you marked only part of a line, the text around it goes along, so a lone word still makes sense.

## Good to know

- **Web pages can read what you type into the form on them.** The comment form in the Browser is drawn inside the page, so the site's own scripts can see what you type or paste there. For anything private, use the message box.
- **Text from a web page goes to your agent.** It is marked as page content, not as an instruction.
- **Annotations are kept.** Quotes, comments and page addresses stay in the plugin's storage on your bb server, also after you send or remove them, so that Undo and the pills in old messages keep working. Removing the plugin deletes them. Images are attachments of your project, like the ones you add to a message.
- **Limits.** One annotation holds up to 20,000 characters of text, a comment up to 10,000.
- **Ask in side chat** shows up only when bb's Side chat plugin is on, and only in a thread that already exists.
- **New thread screen:** choose a project before you add images.
- **Screenshots** need the thread to be open in one bb window only.
- **Dictation** works in the comment form in bb, not in the one on a web page.
- **Selecting inside source files and diffs** needs a Chromium browser or bb Desktop.
- bb's own Agent Annotations can stay on: it lets agents put notes on page elements, and this plugin does not touch it.

<details>
<summary><b>How it works</b></summary>

<br>

- `lib/annotator.ts` finds passages, draws the marks and shows the buttons. The same code runs in bb's window and inside Browser pages. A mark never moves the text: it is a border image or a background, and words inside a line are tinted with the CSS Custom Highlight API. A line with a border of its own does not show it while marked.
- `lib/app-host.ts` knows where text is in bb's window and which message box it belongs to. bb has no API for that, so it reads bb's DOM (seen on bb 0.52). If bb changes it, the buttons stop appearing there.
- `lib/selection-menu.ts` keeps bb's selection menu next to the pointer, and hides it over files, where the plugin shows its own buttons.
- `lib/page.ts` and `lib/page-card.ts` are the script and the comment form inside a Browser page.
- `lib/images.ts` uploads images as attachments of the project and takes the screenshots.
- `lib/pills.ts` gives a pill its icon, color and cross.
- `lib/origin.ts` takes you from a pill to its passage: it opens the place and waits until the text is there.
- `server.ts` stores the annotations and turns each pill into context for the agent when the message is sent.

</details>

## Development

```sh
npm install
npm test
npm run typecheck
bb plugin install .
bb plugin dev
```

## Credits

The idea comes from Inline Comments by qwadrox and Quick Reply by mturilin. The comment form in bb is adapted from Inline Comments (WTFPL). No code is taken from Quick Reply. The icons are from [Lucide](https://lucide.dev); see [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).

## License

[MIT](LICENSE)
