# GenCanvas 两个界面的产品方向（2026-12-11）

> 状态：方向讨论记录，不是最终规格。  
> 触发：Panel Studio 的多次试错说明“AI 生图界面”要先从产品形态反推，而不是继续在现有 modal 上叠功能。

## 1. 这次重新确认的产品形态

GenCanvas 的 Manga 侧不是“一个页面编辑器里塞一个 AI 面板”，而是两个界面、两个工作焦点：

1. **漫画页编辑器**
   - 参考 `manga-editor-desu` 的页面/分格/图层/文字/排版交互。
   - **不包含 AI 生成**。
   - 负责页面结构、分格、图层、非 AI 绘制、文字、气泡、导出。

2. **单元格生图工作区**
   - 参考 Krita + Krita AI Diffusion 的工作方式。
   - 以**当前单元格的画布**为视觉中心，而不是整个漫画页。
   - 生图参数面板尽量紧凑，给画布让出屏幕空间。
   - 采用**悬浮、可移动、可缩放**的窗口形态；它可以覆盖页面编辑器，也可以最大化。
   - 生成结果以模型层/重绘结果的形式应用到当前单元格，然后回到页面编辑器继续排版。

一句话：

```text
Page Editor = 页面与分格
Generation Workspace = 一个分格里的画布 + 生图控制
```

两者共享同一份 Manga 文档，但不共享同一套 UI 状态。

## 2. 参考项目源码观察

### 2.1 Manga Editor Desu

本地参考：`repos/manga-editor-desu/`

关键实现：

- 页面/分格/图片都在 Fabric canvas 里。
- 画布缩放是整个容器 CSS `transform: scale()`，不是 Fabric viewportTransform
  （`js/canvas-manager.js`）。
- 分格是 Fabric Polygon；图片对象通过 `clipPath` 裁到分格形状
  （`js/fabric/fabric-management.js` 的 `moveSettings` / `updateClipPath`）。
- 图片可以在分格内移动/缩放，分格轮廓本身留在文档坐标里。
- 它没有 AI 生图界面，也没有屏幕固定的裁切框。

这验证了我们最近改成的 clipPath 方向：**不要再用屏幕固定轮廓或暗色遮罩来模拟裁切**。

### 2.2 Krita AI Diffusion

本地参考：`repos/krita-ai-diffusion/`（commit `abf8b3e`）

它是 Krita 的插件，不是独立应用：

- 入口是 `ImageDiffusionWidget(DockWidget)`，注册在 Krita 右侧 docker
  （`ai_diffusion/extension.py`）。
- 它**没有自己的画布**；画布是 Krita 的 active document。
- 插件包装当前 Krita document：读取图层、选区、当前图像，生成结果再作为新图层写回。
- 生成 UI 是一个紧凑的垂直面板，而不是一个大 modal：
  - workspace / style / checkpoint
  - Context：selection / layer / region、padding/feather/blend、预览缩略图
  - Generate / Live、strength、进度条
  - Preview reel + history
  - prompt / negative / regions
  - advanced settings（batch、seed、resolution、seamless）
  - control layers / custom workflow

关键源码：

- `ai_diffusion/ui/diffusion.py`：Docker 宿主、页面切换、welcome/generation/history。
- `ai_diffusion/ui/generation.py`：主生成面板布局。
- `ai_diffusion/ui/context.py`：选区/图层/区域上下文与预览。
- `ai_diffusion/ui/widget.py`：高级设置、style 选择等可折叠控件。
- `ai_diffusion/ui/history.py`：结果预览、应用、复制参数、队列历史。
- `ai_diffusion/model/jobs.py`：Job / JobQueue / 结果状态。
- `ai_diffusion/document.py`：Krita document、图层、选区读取。

Krita 本身的完整源码在当前网络下 clone 多次被 TLS reset 中断，未能完整拉取；上面关于宿主/画布/docker 的结论来自插件的公开 API 使用方式，以及 Krita 的 DockerWidget 扩展模型。后续网络稳定时可以补拉。

## 3. 建议的界面结构

### 3.1 Page Editor（常驻）

- 全屏页面画布，保留现有页面/分格编辑。
- 分格被选中时出现“生成/编辑图像”入口。
- 不出现在 Page Editor 里的东西：
  - checkpoint / LoRA / sampler
  - prompt / negative prompt
  - AI 生成队列
  - 重绘 mask 的生图参数

### 3.2 Generation Workspace（悬浮）

建议做成浏览器内的浮动窗口，而不是新开 OS 窗口：

```text
┌──────────────────────────────────────────────┐
│ 当前分格 · 生成工作区        [最大化] [关闭] │
├──────────────────────────────────┬───────────┤
│                                  │ 生成面板  │
│        panel canvas              │           │
│   （尽可能占满可用空间）         │ 模型/LoRA │
│                                  │ 上下文    │
│   pan / zoom / fit               │ 强度      │
│   mask / selection / brush       │ 生成/实时 │
│                                  │ 预览历史  │
│                                  │ prompt    │
│                                  │ 高级设置  │
└──────────────────────────────────┴───────────┘
```

- 窗口可拖动、可缩放、可最大化；建议默认覆盖页面编辑器的大部分区域。
- 画布只显示当前 panel 的 raster/内容，不显示整页；这样生成时不会浪费屏幕在页面其他分格。
- 左侧浮动工具条：pan、zoom、fit、mask brush、eraser、selection。
- 右侧生成面板参考 Krita AI Diffusion：
  1. Base model / LoRA / style
  2. Context（context preview、mask source、padding/feather）
  3. Strength + Generate + Live
  4. Progress
  5. Preview reel/history（点击预览，双击/按钮应用）
  6. Prompt / negative / regions
  7. Advanced（steps、CFG、sampler、seed、batch）
- 结果默认先进入 preview，不直接改文档；用户点 Apply 才生成一个 model layer。
- 关闭窗口时如果有未应用预览，给出“丢弃/保留草稿”选择。
- 生成期间可以继续 pan/zoom，但不阻塞页面编辑器（后续可做 job queue）。

## 4. 技术边界

- **不要在一个 Fabric page canvas 里同时实现页面编辑和 AI 生图 UI。** 两者状态不同：
  - Page Editor：页面、分格、图层、文字、导出。
  - Generation Workspace：panel snapshot、mask、生成参数、job、preview。
- 共享：
  - `renderPanelToCanvas` / rasterFit / panel polygon clip
  - Manga document store
  - Forge provider/catalog
- 隔离：
  - 生成窗口拥有自己的 panel canvas 和 session state。
  - 不让 AI 参数进入页面文档，除非用户明确要保存“上次生成设置”。
- Apply 的语义：
  - 生成结果成为当前 panel 的一个 model layer（或按模式替换/并入）。
  - 保留 undo；关闭 workspace 不自动保存未应用预览。
- 后端：
  - 当前 Forge 是同步请求；先复用。
  - 后续 job queue/取消/进度可以仿 Krita AI Diffusion 的 Job/JobQueue，但不要先把同步流程复杂化。

## 5. 需要产品所有者确认的四个问题

1. **悬浮窗口是浏览器内 overlay，还是独立浏览器窗口/OS 窗口？**
   - 建议：浏览器内 overlay，可拖动/缩放/最大化；后续需要再拆 popup。
2. **生成画布只显示当前分格，还是整页 + 聚焦当前分格？**
   - 建议：只显示当前分格；整页留给 Page Editor。
3. **生成结果默认先预览再 Apply，还是生成完直接落到图层？**
   - 建议：Krita 式预览 + Apply。
4. **非 AI 的图层/文字/分格编辑是否全部留在 Page Editor，Generation Workspace 只做生图与 mask？**
   - 建议：是。

## 6. 下一步

先不要继续改当前 Panel Studio 的细节。下一步应该是：

1. 收敛上面的四个问题；
2. 画一个 Generation Workspace 的低保真布局（窗口、画布、生成面板、工具条）；
3. 再决定是否把当前 `PanelStudio.svelte` 拆成：
   - `PageEditor`（非 AI）
   - `GenerationWorkspace`（panel canvas + Krita-like panel）
4. 拆分前先保留现有页面/分格/图层能力，不要一次性重写文档模型。


## 更新（2026-12-12）：Krita 链接暂缓

Krita `.kra` 与单元格的链接先不做，放到最后。原因是当前 GenCanvas 运行在 WSL，而 Krita 和
`.kra` 文件在 Windows；每次验证链接/打开/同步都要跨系统复制文件，测试成本过高。

当前阶段只保留基础页面编辑与图片拖放上传：

- 图片拖到页面中的具体分格
- 上传到共享 assets
- 写入 panel 的 `imageHash`
- 页面立即重绘、进入现有保存流程

Cell Workspace、Krita 文件链接和 AI 复刻都暂不进入实现范围。


## 2026-12-22 架构拆分决定

第一个拆分已经落地：`CellWorkspace.svelte` 作为独立组件由 Page Editor 动态 import，Page Editor
不进入 Cell Workspace 的构建 chunk；第一版仍为同标签页 overlay，暂不做跨窗口保存。原因和边界见
`docs/manga/rebuild.md`。旧名 Panel Studio
统一改为 Cell Workspace。


## 2026-12-22 final pivot

The two-surface plan is superseded. The user decided all painting, layers, text and AI happen in
Krita/Krita AI Diffusion; GenCanvas keeps only the Page Editor with **one image per cell** and basic
image transforms. Cell Workspace was deleted, AI/Forge controls and endpoints were deleted, and old
Manga test projects were removed. Current model: `docs/manga/rebuild.md`.
