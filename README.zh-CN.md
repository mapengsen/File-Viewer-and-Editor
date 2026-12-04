# File Viewer and Editor

**[在 VS Code 插件市场安装 File Viewer and Editor](https://marketplace.visualstudio.com/items?itemName=pengsen.vscode-visual-html-designer)** · [English](https://github.com/mapengsen/File-Viewer-and-Editor#readme) · 简体中文

**免费，永久免费。**

在 VS Code 中打开、预览和编辑网页、演示文稿、文档、表格、图片及其他文件。支持桌面 VS Code 和 Remote SSH 工作区。

## 支持的文件

| 类型 | 格式与操作 |
| --- | --- |
| 网页 | `.html`、`.htm` 可视化编辑，`.xhtml` 预览 |
| 演示文稿 | `.pptx` 可视化编辑，`.pptm` 预览 |
| 文档 | `.md`、`.markdown` 所见即所得编辑，`.docx`、`.dotx` 编辑 |
| 表格与数据 | `.xlsx`、`.xls`、`.ods`、`.csv`、`.tsv` 表格编辑，`.xlsm` 可查看和改动网格并另存为 `.xlsx`，`.parquet` 可浏览和编辑支持的列 |
| 阅读 | `.pdf`、`.epub` |
| 图片详情 | `.png`、`.jpg`、`.jpeg`、`.gif`、`.bmp`、`.webp`、`.svg`、`.ico`、`.apng`、`.cur`、`.pjpeg`、`.pjp`、`.tif`、`.tiff`、`.heic`、`.heif` |
| 设计文件 | `.svg` 源码编辑和预览，`.xmind` 导图编辑，`.psd`、`.icns` 预览 |
| 字体 | `.ttf`、`.otf`、`.woff`、`.woff2` |
| 压缩包 | `.zip`、`.rar`、`.7z`、`.tar`、`.tar.gz`、`.tgz`、`.jar`、`.apk`、`.vsix`、`.crx` 浏览与解包 |

在 VS Code 的资源管理器中右键文件，使用 **打开方式…** 切换编辑器。SVG 可在 **图片详情** 和 **SVG Editor** 之间切换。图片详情提供缩放、元数据和 EXIF、JSON、复制字段、调整大小和清理元数据。调整大小和清理元数据可用于界面中显示对应按钮的格式，保存前会保留备份。

Markdown 支持源码和可视化模式、目录、表格、公式和图表，以及导出 HTML、DOCX 和 PDF。Markdown 导出 PDF 使用工作区主机上的 Chromium，可通过 `fileEditor.chromiumPath` 指定。

## 安装

在扩展视图搜索 **File Viewer and Editor**，或在 VS Code 快速打开窗口运行 `ext install pengsen.vscode-visual-html-designer`。使用 Remote SSH 时，在已连接的窗口选择将扩展安装到远程主机。

### 使用 VSIX 安装到 Remote SSH 服务器

1. 在 VS Code 连接 Remote SSH 主机，打开服务器上的项目目录。
2. 在已连接的远程窗口打开扩展视图，选择 **Views and More Actions → Install from VSIX...**，选中发布包。确认扩展出现在 **SSH: 主机名** 下。
3. 如果使用服务器终端安装，可先下载[最新 VSIX](https://github.com/mapengsen/File-Viewer-and-Editor/releases/latest)并上传至服务器，再在 VS Code 远程集成终端运行 `code --install-extension <VSIX 路径>`。

扩展进程在工作区所在的主机运行，可视化界面由桌面 VS Code 显示。打印时通过 VS Code 的端口转发打开浏览器。

## 标题快捷键

在 HTML 或 PowerPoint 的编辑画布中，将光标放在段落里，按 `Ctrl+Alt+1` 到 `Ctrl+Alt+6` 可应用对应级别的标题。再按一次相同的组合键可恢复正文。HTML 使用 H1 到 H6 标签，PowerPoint 使用对应的加粗字号。

## 编辑 PowerPoint

1. 在资源管理器右键单击 `.pptx`，选择 **PowerPoint Editor: Open Presentation**。也可以从 **打开方式…** 中选择 **PowerPoint Editor**。
2. 上下滚动左侧缩略图并点击切换幻灯片，也可以用方向键或 Page Up / Page Down 翻页。
3. 单击画布中的标题、正文或表格文字，即可在光标处输入、删除、粘贴或换行。用顶部工具栏调整光标所在段落的字体、字号、粗体、斜体、下划线、删除线、颜色、高亮和对齐。**Edit text** 可打开侧栏文字字段。
4. 使用 **Save** 或 VS Code 的保存快捷键把文字和样式写回原 `.pptx`。可通过 VS Code 撤销、重做或另存为。

底栏支持滑块、加减按钮和 **Fit**。点击百分比可恢复到 100%，也可以在幻灯片画布上按住 Ctrl（macOS 为 Command）滚动鼠标滚轮缩放。

- 顶部 **Insert** 可插入文本框、矩形、圆角矩形、圆、椭圆、三角形、菱形和右箭头。选择后单击放置，或拖动指定大小。
- 双击幻灯片空白处会新建文本框并立即进入输入。顶部还支持增减字号、上下标、项目符号、数字编号、缩进和行距。
- 点顶部 **Select** 显示对象边界，拖动框住要选中的对象，或在 **Objects** 列表勾选。可批量删除空文本框、隐藏对象和普通形状，按 **Delete** 或点顶部 **Delete** 即可删除，支持撤销。

幻灯片画布用于定位文字，复杂图表、动画和母版效果请在 PowerPoint 中查看。编辑器保留原文稿中的这些内容以及备注和媒体文件。旧版 `.ppt` 请先用 PowerPoint 或 LibreOffice 另存为 `.pptx`。

## 编辑 HTML

- 在资源管理器右键单击 `.html` 或 `.htm`，选择 **打开方式… → File Viewer and Editor (HTML)**。要设为默认，选择同一列表里的 **配置默认编辑器…**，再选 **File Viewer and Editor (HTML)**。
- 打开 HTML 文件，点击编辑器右上角的预览按钮，或执行 **HTML Editor: Open Design View**。设计视图默认最大化。
- 在 HTML 可视化编辑器中按 `Shift+Alt+C` 可复制当前文件路径。
- 按 `Ctrl+F` 打开浮动查找框。用 **Aa** 区分大小写、**W** 匹配全词、**.*** 使用正则表达式、**R** 显示替换。按 `Enter` 跳到下一处，`Shift+Enter` 跳到上一处，`Esc` 关闭查找。
- 点击画布即可编辑。工具栏支持段落样式、字体、字号、文本格式、对齐、列表、颜色、插入链接、图片、媒体、表格和符号。
- 将鼠标移到段落或标题上，或把光标放进去，点击左侧的 **+** 可在该段下方插入空白段落并开始输入。
- 从 HTML 画布复制文字会保留原来的字体、字号、颜色和强调格式。从其他应用粘贴富文本时沿用当前位置的字体、字号和颜色，同时保留段落、列表、表格及加粗、斜体等格式。
- 从 Markdown 源码复制内容并粘贴到 HTML 正文时，会自动转换为可编辑的标题、引用、列表、表格和行内格式。
- 点击网格图标并输入总行数和列数可插入表格。新表格的首行是灰底居中表头，单元格使用细灰边框。
- 点进单元格即可编辑文字。点击单元格里的 **⋯** 或右键打开表格菜单，可在上下插行、左右插列、删除所在行列，或调整整行整列的文字对齐。
- 点击工具栏的 **</>** 插入代码块，可填写语言标签并保留代码缩进与换行。选中的文字会填入代码框。将光标放进已插入的代码块，再点 **</>** 可以修改内容和语言。
- 将鼠标移到代码块上，或把光标放进去，可以用右上角的按钮复制代码或删除整个代码块。
- 段落图标显示光标所在的标题级别。点击图标可选择 H1 至 H6 或 Normal，同时修改段落标签、字号和粗细。
- 工具栏末尾的统一标题图标会把当前页面所有 H1 至 H5 的字号和粗细统一为插件对应级别的样式，并把标题文字设为紫色（`#956FE7`）。
- 点击字号图标并选择 **Custom…** 可输入像素字号。选中文字时应用到选区，光标停在段落里时应用到当前段落。
- 左侧目录按正文顺序列出 H1 至 H6，并根据级别嵌套。点击标题可跳到正文，点击箭头可折叠子标题，工具栏左侧的目录按钮可收起整个侧栏。
- 目录会高亮编辑光标所在的章节。子标题被折叠时会高亮可见的上级章节。
- 左右拖动目录和正文之间的分隔线可以调整目录宽度。分隔线获得焦点后也可以用左右方向键调整。
- 目录默认显示 H1 至 H3。用目录按钮旁的筛选图标可调整显示层级，选择会记到下次打开 HTML。
- 单击目录中的页内链接即可跳到对应标题。
- HTML 默认以 85% 显示。在画布上按住 Shift 滚动鼠标滚轮可缩放页面。底栏支持直接输入百分比、拖动滑块和加减。点击重置图标可恢复到 85%。
- 点击工具栏上的字体颜色或文字背景色图标可打开色板。两种色板的最后一行提供标题紫色（`#956FE7`）。点击色块或输入完整的六位十六进制色值后立即应用。
- 底栏的 **HTML** 打开正文 HTML 编辑框，**Full screen** 切换最大化和并排布局，**Print / PDF** 打开浏览器的打印对话框。
- `htmlDesign.syncDelay` 可以调整可视化修改写回源码的延时，默认 300 毫秒。
- 静态页面会加载文档头部的样式以及相对路径资源。画布与打印视图禁用页面自身的脚本。
- Codex、Claude 或其他编辑器修改 HTML 后，已打开的画布和目录会自动刷新，并尽量保留原滚动位置。
- 关闭 HTML 标签页后重新打开，可视化编辑器会恢复该文件上次的滚动位置。
- 源码在可视编辑尚未同步时被修改，设计视图会保留草稿。可以复制草稿，再重新加载最新源码。

## 开发

使用 Node.js 22.12 或更新版本。在此目录运行 `npm ci`、`npm run setup` 和 `npm run build`，再按 F5 启动扩展开发宿主。运行 `npm test` 执行测试，运行 `npm run package` 生成 VSIX。

## 第三方组件

办公文件编辑和预览集成自 Office Viewer，图片详情集成自 Image Details。源码来源及附带资源的许可见 [第三方声明](THIRD_PARTY_NOTICES.md)。
