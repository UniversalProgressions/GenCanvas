# 用户功能与实现索引

本索引按用户可见功能组织。菜单和侧栏入口可在 [`index.html`](../../repos/manga-editor-desu/index.html) 对照；列出的文件是主要阅读入口，不代表功能只由单个文件实现。

## 项目、文件和多页

| 功能 | 入口 / 实现 | 行为 |
| --- | --- | --- |
| 项目保存、打开、追加/替换 | [`project-management.js` 第 19-165 行](../../repos/manga-editor-desu/js/project-management.js#L19-L165) | 保存时整理多页状态和资源为项目文件；打开 `.lz4`/`.zip` 时询问替换或追加。 |
| 自动保存、崩溃恢复 | [`js/core/auto-save.js`](../../repos/manga-editor-desu/js/core/auto-save.js) | 周期性将页面和元数据写入浏览器 IndexedDB，启动时检查恢复数据。 |
| 新建页面、尺寸和模板 | [`panel-template.js` 第 1-110 行](../../repos/manga-editor-desu/js/sidebar/panel/panel-template.js#L1-L110)、[`canvas-manager.js` 第 1-196 行](../../repos/manga-editor-desu/js/canvas-manager.js#L1-L196) | 创建不同页面尺寸及初始面板/图形。 |
| 页面切换 | [`bottom-bar.js` 第 138-170 行](../../repos/manga-editor-desu/js/ui/bottom-bar.js#L138-L170) | 切换前保存当前页，再按 GUID 装载目标页。 |
| 页面重排 | [`bottom-bar.js` 第 147-176 行](../../repos/manga-editor-desu/js/ui/bottom-bar.js#L147-L176)、[第 337-369 行](../../repos/manga-editor-desu/js/ui/bottom-bar.js#L337-L369) | 左右移动/拖动会更新页面 DOM 和 `btmProjectsMap` 顺序。 |
| 页面删除 | [`bottom-bar.js` 第 182-214 行](../../repos/manga-editor-desu/js/ui/bottom-bar.js#L182-L214) | 删除前确认；确认后从页面映射和 DOM 移除。若删当前页则转到相邻页；删完最后一页则初始化空白页。代码注明页级历史不能撤销删除。 |
| 图片导入 | [`canvas-manager.js` 第 282-351 行](../../repos/manga-editor-desu/js/canvas-manager.js#L282-L351) | 通过文件读取和 Fabric Image 加入画布，必要时按页面比例缩放。 |
| PNG/图像、剪贴板、SVG 导出 | [`project-management.js` 第 166-248 行](../../repos/manga-editor-desu/js/project-management.js#L166-L248) | 导出当前成品；与完整项目文件保存是不同路径。 |
| 清空、设置保存/重置 | File 菜单；[`index.html` 第 351-456 行](../../repos/manga-editor-desu/index.html#L351-L456) | 项目清空、设置管理等菜单操作。 |

## 画布创作工具

| 功能 | 主要实现 |
| --- | --- |
| 图层列表、对象选择/锁定提示 | [`js/layer/layer-management.js` 第 1-172 行](../../repos/manga-editor-desu/js/layer/layer-management.js#L1-L172) |
| 画布对象事件、撤销/重做 | [`js/fabric/fabric-management.js` 第 1-126 行](../../repos/manga-editor-desu/js/fabric/fabric-management.js#L1-L126)、[`js/layer/image-history-management.js` 第 1-179 行](../../repos/manga-editor-desu/js/layer/image-history-management.js#L1-L179) |
| 面板形状、分格、刀具、随机切分 | [`panel-template.js`](../../repos/manga-editor-desu/js/sidebar/panel/panel-template.js)、[`js/sidebar/panel/knife/`](../../repos/manga-editor-desu/js/sidebar/panel/knife)、[`js/panel/random-cut.js`](../../repos/manga-editor-desu/js/panel/random-cut.js) |
| 笔刷绘制 | [`js/sidebar/pen/pen-tools.js`](../../repos/manga-editor-desu/js/sidebar/pen/pen-tools.js)、[`js/sidebar/pen/original-brush.js`](../../repos/manga-editor-desu/js/sidebar/pen/original-brush.js)、[`js/sidebar/pen/fabric/brushes/`](../../repos/manga-editor-desu/js/sidebar/pen/fabric/brushes) |
| 网点和效果 | [`js/sidebar/tone/tone-manager.js`](../../repos/manga-editor-desu/js/sidebar/tone/tone-manager.js)、[`js/sidebar/effect/effect-manager.js`](../../repos/manga-editor-desu/js/sidebar/effect/effect-manager.js) |
| 对话气泡（模板/自由绘制/文字） | [`js/sidebar/speechBubble/`](../../repos/manga-editor-desu/js/sidebar/speechBubble) |
| 文字装饰和竖排 | [`js/sidebar/text/text-decor.js`](../../repos/manga-editor-desu/js/sidebar/text/text-decor.js)、[`js/sidebar/text/vertical-text.js`](../../repos/manga-editor-desu/js/sidebar/text/vertical-text.js) |
| 图像文字效果 | [`text-2-manager.js` 第 1-144 行](../../repos/manga-editor-desu/js/sidebar/text/text-2-manager.js#L1-L144)；`switchText2()`、`text2Insert()`、`createText2()` 切换效果并保留公共参数。 |

## AI、资料和其他功能

| 功能 | 主要实现 |
| --- | --- |
| 文生图、图生图、放大、去背景、角度生成、局部重绘 | [`js/ai/ai-management.js` 第 1-166 行](../../repos/manga-editor-desu/js/ai/ai-management.js#L1-L166) |
| AI provider 注册与各服务适配 | [`js/ai/provider/`](../../repos/manga-editor-desu/js/ai/provider) |
| LLM 和自动 prompt | [`js/ai/prompt/llm/`](../../repos/manga-editor-desu/js/ai/prompt/llm)、[`js/ai/prompt/auto/`](../../repos/manga-editor-desu/js/ai/prompt/auto) |
| 参考图表/资料库 | [`js/ai/reference/reference-sheet-window.js`](../../repos/manga-editor-desu/js/ai/reference/reference-sheet-window.js)、[`js/ai/reference/reference-generator.js`](../../repos/manga-editor-desu/js/ai/reference/reference-generator.js)、[`js/db/reference-repository.js`](../../repos/manga-editor-desu/js/db/reference-repository.js) |
| API 使用统计和成本仪表盘 | [`js/dashboard/dashboard-ui.js`](../../repos/manga-editor-desu/js/dashboard/dashboard-ui.js)、[`js/dashboard/api-cost-storage.js`](../../repos/manga-editor-desu/js/dashboard/api-cost-storage.js) |
| 首次启动教程 | [`js/ui/tutorial.js` 第 1-126 行](../../repos/manga-editor-desu/js/ui/tutorial.js#L1-L126) |
| 快捷键 | [`js/shortcut.js` 第 1-56 行](../../repos/manga-editor-desu/js/shortcut.js#L1-L56) |
| 多语言 UI | [`js/ui/third/i18next.js`](../../repos/manga-editor-desu/js/ui/third/i18next.js) |
| PWA 安装入口 | [`manifest.json`](../../repos/manga-editor-desu/manifest.json)、[`service-worker.js`](../../repos/manga-editor-desu/service-worker.js) |

参考资料窗口支持卡片视图/筛选、拖动缩放及导入导出，并有本地 repository；细节见 [`reference-sheet-window.js` 第 96-165 行](../../repos/manga-editor-desu/js/ai/reference/reference-sheet-window.js#L96-L165)。
