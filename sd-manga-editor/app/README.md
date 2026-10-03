# SD Manga Editor app prototype

This Svelte 5 + Vite app is currently a small browser prototype for evaluating
the File System Access API. It is not yet the reimplemented editor, and its
eventual workspace/package structure remains undecided.

## Run locally

From this directory:

```bash
bun run dev -- --host 0.0.0.0 --port 4173
```

Open the printed localhost URL in a Chromium-based browser. `localhost` is a
secure context for this API, so this local prototype does not need HTTPS.

## Try the directory workflow

1. Create a new, empty temporary directory using your file manager.
2. In the app, click **选择目录** and grant read/write access to that directory.
   Nothing is written just by selecting it.
3. Click **创建演示项目**. The app creates a uniquely named
   `sd-manga-editor-demo-*` subdirectory containing `project.json`.
4. Rename the project in the page and click **保存项目**; the app writes
   `project.json` and reads it back.
5. Optionally click **添加图像**. The selected image is copied under the
   project's `assets/` directory, added to `project.json`, then read back for
   preview.

The prototype never scans the selected parent directory and does not overwrite
an existing demo project: each created subdirectory has a random suffix. It
does not demonstrate directory enumeration or deletion, and it does not use
IndexedDB, OPFS, or an Elysia endpoint. Directory handles live in memory only,
so reloading the page requires selecting the directory again. This is not yet a
PWA; installability, service-worker caching, and offline behavior have not been
implemented or tested.

The demo tests a Chromium browser's API availability on localhost; it does not
establish support in Firefox or Safari. The real native directory picker
requires a user gesture and cannot be fully exercised by the current automated
browser controls.

## Checks

```bash
bun run test
bun run check
bun run build
```

The Vitest suite runs in Playwright Chromium browser mode.
