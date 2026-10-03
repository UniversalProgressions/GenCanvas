# 应用结构与启动路径

## 总体结构

上游是静态单页面应用，HTML 直接装载 UI、第三方库及项目脚本，没有常规的前端打包器入口。启动 boot 流程调用 `initResizeCanvas()` 初始化画布，然后显示导航、标题区和底部抽屉；启动代码见 [`index.html` 第 151-218 行](../../repos/manga-editor-desu/index.html#L151-L218)。顶部菜单、侧栏分别见[第 343-456 行](../../repos/manga-editor-desu/index.html#L343-L456)和[第 783-930 行](../../repos/manga-editor-desu/index.html#L783-L930)。

第三方依赖和项目脚本通过 HTML 按顺序加载，核心、UI、画布、项目、AI、图层和侧栏模块依赖浏览器全局对象协作。脚本顺序见 [`index.html` 第 2383-2597 行](../../repos/manga-editor-desu/index.html#L2383-L2597)及[第 2622-2678 行](../../repos/manga-editor-desu/index.html#L2622-L2678)。

## 主要目录与入口

| 上游路径 | 职责 |
| --- | --- |
| [`index.html`](../../repos/manga-editor-desu/index.html) | 页面入口、菜单/面板结构、第三方库和项目脚本装载。 |
| `css/`、`html/` | 样式、语言和 UI 静态片段。 |
| [`js/canvas-manager.js`](../../repos/manga-editor-desu/js/canvas-manager.js) | Fabric 画布、页面尺寸、缩放和图片导入。 |
| [`js/project-management.js`](../../repos/manga-editor-desu/js/project-management.js) | 项目保存/打开、设置和成品导出。 |
| `js/core/` | 自动保存、压缩和项目格式。 |
| `js/layer/`、`js/fabric/` | 图层、Fabric 事件、历史快照和资源映射。 |
| `js/sidebar/` | 分格、刀具、绘图、气泡、文字、网点、效果等创作工具。 |
| `js/ai/` | AI 调用、provider、prompt 和参考资料。 |
| `js/ui/` | 通用 UI、教程及多页底栏。 |
| `js/db/` | 浏览器本地参考资料存储。 |
| `third/`、`font/`、`02_images_svg/`、`03_images/` | 第三方库、字体及静态素材。 |
| `test/` | 交互示例 HTML 和测试素材；不是主要的自动化单元测试套件。 |

## 画布和状态流

- 画布尺寸与初始化在 [`js/canvas-manager.js` 第 1-196 行](../../repos/manga-editor-desu/js/canvas-manager.js#L1-L196)；图片导入在[第 282-351 行](../../repos/manga-editor-desu/js/canvas-manager.js#L282-L351)。
- 新页面和页面模板入口在 [`loadBookSize()`](../../repos/manga-editor-desu/js/sidebar/panel/panel-template.js#L1-L70)；图形模板接续在 [`panel-template.js` 第 72-110 行](../../repos/manga-editor-desu/js/sidebar/panel/panel-template.js#L72-L110)。
- Fabric 事件集中绑定后接入自定义历史管理，事件处理见 [`js/fabric/fabric-management.js` 第 1-126 行](../../repos/manga-editor-desu/js/fabric/fabric-management.js#L1-L126)。
- 多页索引和底部缩略图由 [`js/ui/bottom-bar.js`](../../repos/manga-editor-desu/js/ui/bottom-bar.js) 管理；页面状态和项目格式见[项目状态文档](./project-format-and-state.md)。

```text
菜单 / 侧栏 / 底栏
       │ 操作画布或切换页面
       ▼
Fabric Canvas ──对象事件──► 历史快照管理 ◄──► imageMap 资源映射
                                  │
                    ┌─────────────┴──────────────┐
                    ▼                            ▼
            自动保存到 IndexedDB          项目归档后下载
```

该图是对实现数据流的概括，不是上游正式架构图。历史和图像映射见 [`js/layer/image-history-management.js`](../../repos/manga-editor-desu/js/layer/image-history-management.js)。

## 外部服务边界

画布编辑和项目保存的主要路径在浏览器内完成；AI 图像生成等功能通过 provider 调用外部服务。通用调用入口见 [`js/ai/ai-management.js` 第 1-166 行](../../repos/manga-editor-desu/js/ai/ai-management.js#L1-L166)，provider 注册和适配见 [`js/ai/provider/`](../../repos/manga-editor-desu/js/ai/provider)。静态部署或 PWA 缓存不代表远程 AI 服务可离线工作。
