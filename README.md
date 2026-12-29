# Markdown Format Bar

Color text, highlight phrases, and adjust Markdown headings on desktop and mobile. The formatting bar starts hidden. No runtime dependencies beyond Obsidian.

With **Bar Organizer** active, the controls dock automatically in its **Format** section while editing. The toggle command and context menu then control the unified bar. If Bar Organizer is absent or disabled, or you disable the Format section, your saved standalone bar preference applies.

## Format a note

In editing mode, select a phrase or place the cursor in a word. Open the editor context menu and choose **Text color** or **Highlight**. Choose a swatch or use the native color input. Arrow keys move between swatches, Enter applies, and Escape or a tap outside dismisses the picker.

In Live Preview, double-click a word inside a rendered color or highlight to format just that word. Right-click the rendered text with no selection to target the whole wrapper.

With no selection inside an existing color or highlight, the action targets that entire layer. Select just part of it to change that part and keep both sides unchanged. Each enabled context menu picker is followed by a one-click **Remove text color** or **Remove highlight** action, even on plain text. Removing leaves the cursor at the end of the affected range.

Applying a color or highlight clears the selection and moves the cursor beyond the closing tags and one existing space or tab. At line end the plugin adds one space so you can keep typing unstyled text. Adjacent punctuation stays in place.

In standalone mode, choose **Show formatting bar** for a single row above each Markdown editor. **A** and **H** open the pickers. **H−** removes a hash and **H+** adds one. Switch **Line** (current line or selection) to **All** (whole file) beside the heading buttons. This choice is saved across editors and can also be set under **Default heading bar scope**. The **×** hides the bar everywhere. Reading view stays clear.

Under **Settings → Markdown Format Bar**, edit or reorder both text palettes and named highlights, reset recent colors, reverse the heading buttons, or choose which menu entries appear. Text colors use six hex digits. Highlights accept eight including opacity, with A6 added to six-digit colors.

## Commands

Assign shortcuts under **Settings → Hotkeys**. No shortcuts are assigned automatically.

| Command | ID |
| --- | --- |
| Toggle formatting bar | toggle-format-bar |
| Apply text color | pick-text-color |
| Apply last-used text color | apply-last-text-color |
| Remove text color | remove-text-color |
| Apply highlight color | pick-highlight-color |
| Apply last-used highlight color | apply-last-highlight-color |
| Remove highlight | remove-highlight |
| Promote heading (remove #) | promote-heading |
| Demote heading (add #) | demote-heading |
| Promote all headings in file (remove #) | promote-all-headings |
| Demote all headings in file (add #) | demote-all-headings |
| Remap heading levels… | remap-headings |

**Decrease heading level** with Promote (H2 → H1 → plain text). **Increase heading level** with Demote (plain text → H1 → H2). In a multiline selection containing headings, only headings shift. With no headings, Demote adds H1 to each eligible nonblank line.

Whole-file commands shift existing hash headings in one undo step. Whole-file promotion preserves H1. Both scopes skip YAML frontmatter, fenced and indented code, and display math.

**Allow heading overflow past H6** is on by default. Demoting H4/H5/H6 gives H5/H6/H7, so promoting restores the original levels. H7–H12 are temporary hash markers beyond standard Markdown headings. Demotion stops at H12. Turn overflow off to stop at H6 while keeping promotion available for existing overflow.

Open **H#** or run **Remap heading levels…** to see counts for each level in the file. Choose targets with −, + or the dropdown (including **Plain**), then press **Apply** or Enter. All changes use the original levels and undo together. **H7+ → H6** immediately flattens only overflow levels.

## Note format

The plugin writes inline HTML and needs no custom renderer.

    <mark style="background: #FFF3A3A6;"><span style="color:#c00000">Example</span></mark>

Legacy font colors and marks are recognized. Removing a highlight with other attributes retains them on a neutral span. Multiline selections are formatted line by line, leaving blank lines and common block prefixes alone. Use balanced inline tags on a single line. Unmatched and unrelated tags are left intact. Markdown inside HTML can render differently across readers.

## Install and build

Requires Obsidian 1.5.0 or later. For manual installation, place main.js, manifest.json and styles.css in the markdown-format-bar folder under your vault’s plugin directory, then enable it in Community plugins.

With Node 22, run the following from the repository root.

    npm ci
    npm run lint
    npm run check
    npm test
    npm run build

Use npm run dev for watch mode. Tests include pure formatting cases, jsdom integration, and a production bundle limit of 60,000 bytes.

MIT licensed.
