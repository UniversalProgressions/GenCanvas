# 项目格式、编辑状态与保存恢复

## 编辑状态和历史

Fabric canvas 对象是当前编辑内容；`stateStack` 和 `currentStateIndex` 维护用于撤销/重做的历史快照。`captureState()` 序列化自定义 canvas JSON 并写入历史，见 [`js/layer/image-history-management.js` 第 1-179 行](../../repos/manga-editor-desu/js/layer/image-history-management.js#L1-L179)。Fabric 的对象新增、修改、清空等事件在 [`js/fabric/fabric-management.js` 第 1-126 行](../../repos/manga-editor-desu/js/fabric/fabric-management.js#L1-L126) 接入管理；`withoutHistory()` 和防抖提交等机制减少控件变化产生的多余历史项。

## 图像资源映射

自定义 `customToJSON()` 将图像对象的 `data:`/`blob:` 资源替换成哈希键，二进制数据登记于 `imageMap`；恢复时 `restoreImage()` 再按引用还原。见 [`js/layer/image-history-management.js` 第 179-334 行](../../repos/manga-editor-desu/js/layer/image-history-management.js#L179-L334)。因此状态 JSON 可能引用独立管理的图像资源；持久化/恢复时必须同时保持状态和资源引用完整。

## 显式项目文件

`generateProjectFileBufferListCore()` 生成的内容包括：

- `state_XXXXXX.json`：状态快照；
- `canvas_info.json`：画布信息；
- `fonts.json`：项目字体；
- `reference_sheets.json`：参考图表；
- `text2img_basePrompt.json`：图像文字基础 prompt；
- `preview-image.jpeg`：预览图；
- 哈希命名的 `.img`：图片二进制资源。

归档结构见 [`js/core/compression/project-compression.js` 第 1-95 行](../../repos/manga-editor-desu/js/core/compression/project-compression.js#L1-L95)。这会聚合项目状态及资源为单个可下载文件，而不是逐对象写入服务端数据库。

### 保存和打开

File 菜单保存先收集多页状态，再合并成一个带时间/页数信息的 `.lz4` 文件下载；入口见 [`js/project-management.js` 第 19-89 行](../../repos/manga-editor-desu/js/project-management.js#L19-L89)。打开支持 `.lz4` 与 `.zip`，并在替换和追加项目之间询问用户，见[第 92-165 行](../../repos/manga-editor-desu/js/project-management.js#L92-L165)。解压后按条目恢复状态、图片、画布信息、字体和参考资料，见 [`project-compression.js` 第 122-264 行](../../repos/manga-editor-desu/js/core/compression/project-compression.js#L122-L264)。

单张图片导入和 PNG/SVG/剪贴板导出是另一条路径：[`canvas-manager.js` 第 282-351 行](../../repos/manga-editor-desu/js/canvas-manager.js#L282-L351)、[`project-management.js` 第 166-248 行](../../repos/manga-editor-desu/js/project-management.js#L166-L248)。导出成品不是完整的可编辑项目备份。

## 自动保存

[`js/core/auto-save.js` 第 1-188 行](../../repos/manga-editor-desu/js/core/auto-save.js#L1-L188) 的 `AutoSaveManager` 按设置周期写入 IndexedDB（`autoSaveStorage/projectAutoSave`）；启动时 `checkRecovery()` 检查恢复数据。它是当前浏览器的本地持久层，不是服务器备份或跨设备同步。

## 由实现直接可见的约束

- 显式保存要序列化并打包多页状态及其引用资源，结果下载为一个项目文件。
- 自动保存依赖当前浏览器的 IndexedDB；清除浏览器站点数据或更换浏览器/设备，可能无法取得原恢复记录。
- 页面追加/替换是不同语义，导入时由用户显式选择。
- 项目图像和历史快照可能较大；浏览器内序列化、打包、解压产生的时间和峰值内存应针对不同项目规模实测，不能仅从代码推出固定容量上限。
