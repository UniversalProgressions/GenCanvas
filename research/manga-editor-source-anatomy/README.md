# Manga Editor Desu 源码解剖

这里记录上游项目**现在是什么、代码在哪里、功能如何实现**，用于重构前的源码研究；不是新版本的产品需求或架构设计。未来是否建立 `manga-editor` 项目、以及是否拆分多个 package，尚未决定。相关设计应在决策后另行归档，避免与本源码解剖混淆。

## 研究基线

- 上游：[new-sankaku/manga-editor-desu](https://github.com/new-sankaku/manga-editor-desu)
- 本地只读副本：[`repos/manga-editor-desu`](../../repos/manga-editor-desu)
- 本次导入的上游 `main`：`04e0cf3de1f3677682f6d1831f2713db70e441ba`
- 源码用 `git subtree add --prefix=repos/manga-editor-desu ... main --squash` 导入；不直接修改 `repos/` 中的文件。

代码引用路径相对于仓库根目录，行号对应上述版本；上游后续更新后应重新核对。文中会区分可直接确认的实现事实、从实现推导的风险，以及使用者的体验反馈，不将推测当成已证实的根因。

## 阅读路线

1. [architecture.md](./architecture.md)：入口、目录职责和状态流。
2. [features.md](./features.md)：用户可见功能与主要实现位置。
3. [project-format-and-state.md](./project-format-and-state.md)：编辑状态、序列化、项目保存/恢复和自动保存。
4. [quality-and-observations.md](./quality-and-observations.md)：工程/测试形态、已确认的页面删除行为和待验证问题。

重构方向的开放讨论另记于仓库级 [`manga-editor-rebuild-discussion.md`](../manga-editor-rebuild-discussion.md)，不作为本源码解剖的结论。

## 一句话模型

这是一个运行在浏览器中的静态漫画编辑器。Fabric.js 画布承载编辑对象，历史状态及图像资源在客户端维护；显式保存将多页状态和资源打包下载为项目文件，自动恢复使用浏览器 IndexedDB。本地没有承载项目数据的服务端数据库。
