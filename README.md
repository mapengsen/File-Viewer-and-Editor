# File Viewer and Editor

**[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=pengsen.vscode-visual-html-designer)** · English · [简体中文](https://github.com/mapengsen/File-Viewer-and-Editor/blob/main/README.zh-CN.md)

**Free, forever.**

Open, preview, and edit web pages, presentations, documents, spreadsheets, images, and more in desktop VS Code and Remote SSH workspaces.

Open files refresh automatically when another tool saves or replaces them. Click **Refresh File** (↻) in the upper-right corner of any File Viewer and Editor tab to refresh it manually. Markdown also reloads local images. Text editors use the current VS Code document. If refreshing would overwrite unsaved edits, save your work first.

### Auto reveal in Explorer

Click **Auto Reveal Off** in the lower-left status bar to make Explorer expand the active file’s folder when you open or switch tabs. Click **Auto Reveal On** to stop following tabs. You can still expand folders manually. Click the locate icon (`$(target)`) next to it at any time to immediately reveal the active file in Explorer and expand its folder.

Auto reveal defaults to off. The switch uses VS Code’s `explorer.autoReveal` user setting for all file types and projects, including after a restart. Existing settings are respected. A gear next to the switch indicates a workspace override. Hover to see the effective setting for that project.

### Notifications

Popup notifications are off by default. Turn on `fileEditor.notifications` in VS Code settings for feedback about copying, saving, exporting and extracting files. Confirmation dialogs and error pages remain available. The setting only affects this extension.

### Restoring previews at startup

On startup, a background worker prepares the first view of restored files across editor groups, including Remote SSH files. Each group keeps its selected tab. Depending on the format, the preview shows an image, the first PDF page or slide, the first rows of a spreadsheet, formatted text, a font sample or an archive listing. VS Code creates the interactive editor when you first show the tab and keeps it available when you switch away.

Changed or closed tabs discard their cached previews. Unsaved files, files over the size or memory limits, and previews that fail or time out use the regular editor loading path. Turn off `fileEditor.preloadRestoredTabs` in Settings to disable startup previews.

## Supported files

| Type | Formats and capabilities |
| --- | --- |
| Web pages | Visually edit `.html` and `.htm`. Preview `.xhtml`. |
| Presentations | Visually edit `.pptx`. Preview `.pptm`. |
| Documents | Visually edit Markdown (`.md`, `.markdown`) and Word (`.docx`, `.dotx`). |
| Configuration | Edit `.toml` with syntax highlighting, live diagnostics, and Taplo formatting. |
| Spreadsheets and data | Edit `.xlsx`, `.xls`, `.ods`, `.csv`, and `.tsv`. View and edit `.xlsm` grids and export a copy as `.xlsx`. Browse `.parquet` files and edit supported columns. |
| Reading | View `.pdf` and `.epub`. |
| Image details | `.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp`, `.webp`, `.svg`, `.ico`, `.apng`, `.cur`, `.pjpeg`, `.pjp`, `.tif`, `.tiff`, `.heic`, and `.heif`. |
| Design files | Edit and preview SVG source, edit XMind mind maps, and preview `.psd` and `.icns`. |
| Fonts | Preview `.ttf`, `.otf`, `.woff`, and `.woff2`. |
| Archives | Browse and extract `.zip`, `.rar`, `.7z`, `.tar`, `.tar.gz`, `.tgz`, `.jar`, `.apk`, `.vsix`, and `.crx`. |

Right-click a file in Explorer and select **Open With…** to choose an editor. For SVG, choose between **Image Details** and **SVG Editor**. Image Details provides zoom, metadata, EXIF, JSON, field copying, resizing, and metadata removal. Formats that support resizing or metadata removal show the corresponding buttons. These operations save a backup first.

Images open with the details sidebar and image shadow hidden. Click the image or its thumbnail to copy the full file path and focus the preview. Drag the image to pan when zoomed in. The zoom level and scroll position stay the same on click. Use the toolbar in the bottom-left corner to zoom, show details, copy the full path, or toggle the image shadow.

The Markdown editor offers source and visual modes, line numbers (shown by default and toggleable from the top toolbar or `fileEditor.showLineNumbers`), an outline, tables, formulas, diagrams, and export to HTML, DOCX, and PDF. PDF export requires Chromium on the workspace host. You can set its path with `fileEditor.chromiumPath`.

Markdown line numbers match the source file. Hidden blank lines, table separators and code fences still count, so visible numbers can skip ahead. Wrapping a long line does not add a source line. With the cursor in the document, the status bar shows the current source line and total line count.

Hover over a Markdown table and click **+** on its left to add a blank paragraph below the table and move the cursor there.

Press **F9** or click the yellow bookmark in the toolbar to highlight the current line, selected lines or selected table rows. Repeat either action to clear the marks. Hover over the bookmark to see your configured shortcut. The yellow dot is a status indicator only. In Markdown it sits below the line number, which matches the size of ordered list numbers. The viewer stores marks separately from the file. This works in Markdown, HTML, XHTML, TOML, SVG source, Word, editable PowerPoint (`.pptx`), selectable PDF and EPUB text, and spreadsheet and Parquet grids.

Drag to select text in the Markdown editor, including text that already has a color. The **A** and **◆** toolbar buttons show the selection's font and background colors. Pick a swatch or enter a six-digit hex value to recolor the selection, or click **Clear** to remove its inline formatting. Colors are saved with the Markdown file.

To apply the color shown under **A**, select text, open the font-color palette, and click outside it. Press **Esc** to cancel.

Click the red **Editing mode** pencil beside Settings in the Markdown toolbar to color new, pasted, and replacement text red. Click it again to resume regular typing. Open Markdown editors also refresh local images when the underlying file is changed or replaced in place.

Press **Ctrl+F** on Windows or Linux or **Cmd+F** on macOS to open search in supported editors and viewers. In Markdown you can scroll and select text with search open. Press **Ctrl+F** or **Cmd+F** again to return to the search field. PowerPoint can navigate to a matching slide, and Parquet can jump to a matching row across pages.

To make the extension your default for a supported file type, right-click a file in Explorer and choose **Open With… → Configure Default Editor…**, then select the corresponding editor. For `.toml`, select **File Viewer and Editor (TOML)**. Both the extension’s TOML editor and the VS Code text editor provide Taplo formatting and show syntax errors and duplicate keys. Formatting and validation run locally in the extension host.

## Installation

Search for **File Viewer and Editor** in the Extensions view or run `ext install pengsen.vscode-visual-html-designer` from Quick Open. For Remote SSH, install the extension on the remote host from the connected VS Code window.

### Install a VSIX on a Remote SSH host

1. Connect to the SSH host in VS Code and open your project folder.
2. In the Extensions view, choose **Views and More Actions → Install from VSIX…** and select the [latest VSIX](https://github.com/mapengsen/File-Viewer-and-Editor/releases/latest). Check that the extension appears under **SSH: hostname**.
3. To install from the server terminal, upload the VSIX and run `code --install-extension <path-to-vsix>` in the remote integrated terminal.

The extension runs on the workspace host and displays its editors in desktop VS Code. Printing opens a browser through VS Code port forwarding.

## Configure shortcuts

Run **File Viewer and Editor: Configure Shortcuts** from the Command Palette to open the `fileEditor.shortcuts` setting. This setting applies within the extension's file views. Set an action to a key combination, a list of alternatives, or an empty string to disable it. Omitted actions keep their built-in shortcuts. `mod` means Ctrl on Windows/Linux and Cmd on macOS. Markdown's checklist has no default binding, so Ctrl+J remains available to VS Code.

```json
"fileEditor.shortcuts": {
  "markLine": "f9",
  "find": "mod+f",
  "heading1": "ctrl+alt+1",
  "checklist": "mod+alt+t"
}
```

## Heading shortcuts

In the HTML or PowerPoint canvas, place the cursor in a paragraph and press `Ctrl+Alt+1` through `Ctrl+Alt+6` to apply the corresponding heading level. Press the same shortcut again to restore body text. HTML uses H1 through H6 tags. PowerPoint applies the corresponding bold font size.

## Edit PowerPoint

1. Right-click a `.pptx` file and select **PowerPoint Editor: Open Presentation**, or choose **PowerPoint Editor** under **Open With…**.
2. Use the thumbnails, arrow keys, or Page Up and Page Down to switch slides.
3. Click a heading, paragraph, or table cell to edit it in place. The toolbar controls font, size, bold, italic, underline, strikethrough, color, highlighting, and alignment. **Edit text** opens the text fields in the side panel.
4. Use **Save** or the VS Code save shortcut to write your edits to the original `.pptx`. The editor supports Undo, Redo, and Save As.

Use the bottom toolbar to zoom or fit the slide. Click the percentage to reset to 100%, or hold Ctrl (Command on macOS) and scroll over the canvas.

- **Insert** offers text boxes, rectangles, rounded rectangles, circles, ellipses, triangles, diamonds, and right arrows. Click to place the shape or drag to size it.
- Double-click blank space on a slide to add a text box and start typing. The toolbar also offers font size adjustments, superscript, subscript, bullets, numbering, indentation, and line spacing.
- Use **Select** to show object boundaries and drag to select objects, or select them in **Objects**. Press Delete to remove selected shapes, empty text boxes, or hidden objects. Undo restores them.

For complex charts, animations, and slide master effects, use PowerPoint. The editor preserves those presentation parts, notes, and media. Convert legacy `.ppt` files to `.pptx` in PowerPoint or LibreOffice.

## Edit HTML

- Right-click a `.html` or `.htm` file and select **Open With… → File Viewer and Editor (HTML)**. To make it the default, choose **Configure Default Editor…** from the same menu.
- From the HTML source editor, click the preview icon or run **HTML Editor: Open Design View**. Design View opens maximized.
- Press `Shift+Alt+C` to copy the current file path. Press `Ctrl+F` for floating Find and Replace. **Aa** toggles case sensitivity, **W** matches whole words, **`.*`** uses a regular expression, and **R** opens Replace. Use Enter and Shift+Enter to navigate matches and Esc to close.
- Click the canvas to edit. The toolbar supports paragraph styles, fonts, font sizes, alignment, lists, colors, links, images, media, tables, and symbols. Use **+** next to a paragraph or heading to insert a blank paragraph below it.
- Copying from the canvas preserves font, size, color, and emphasis. Rich text pasted from other apps adopts the destination font, size, and color while keeping structure and emphasis. Pasted Markdown source becomes editable headings, quotes, lists, tables, and inline formatting.
- Use the table icon to specify rows and columns. New tables use a centered gray header row and thin gray borders. Click a cell to edit it, or use its **⋯** or context menu to insert, delete, or align rows and columns.
- Hover over a table to reveal **+** and a trash button on its left. **+** adds a blank paragraph below the table and moves the cursor there. The trash button deletes the whole table. Use **Undo** to restore it.
- Use **</>** to insert or edit a code block with a language label. Selected text is filled in automatically. Hover over or focus a code block to reveal its copy and delete buttons.
- The paragraph control shows the current heading level and lets you select H1 through H6 or Normal. The final toolbar control standardizes H1 through H5 across the page and applies purple (`#956FE7`). Use **Custom…** in the font size menu to enter a pixel size.
- The outline lists headings in document order and highlights the section containing the cursor. Clicking a heading in the outline moves the editing cursor to that heading. Collapse sections with the arrows or hide the outline with the toolbar button. Drag the divider or focus it and use the arrow keys to resize it. The default depth is H3, and the depth filter remembers your selection.
- HTML opens at 85% zoom. Hold Shift and scroll over the canvas, or use the bottom zoom controls. Enter a percentage directly or reset to 85%. The font and highlight palettes apply a swatch or a complete six-digit hex color immediately. To reuse the color shown under **A**, select text, open the font-color palette, and click outside it.
- The bottom toolbar provides **HTML** for editing body source, **Full screen** for switching layout, and **Print / PDF** for browser printing. The `htmlDesign.syncDelay` setting controls the delay before visual edits are written to source. It defaults to 300 ms.
- The canvas loads the page’s styles and relative assets with page scripts disabled. External edits refresh the canvas and outline while keeping the scroll position where possible. Reopening a file restores its last position. If the source changes during a pending visual edit, the editor keeps the draft so you can copy it before reloading.

## Development

Use Node.js 22.12 or newer. Run `npm ci`, `npm run setup`, and `npm run build`, then press F5 to start the extension development host. Run `npm test` for tests and `npm run package` to build a VSIX.

## Third-party components

Office file editing and previews are integrated from Office Viewer. Image Details is integrated from Image Details. See the [third-party notices](THIRD_PARTY_NOTICES.md) for source and license information.
