# @gencanvas/atlas

The Phase 1a Atlas front end. Svelte 5 + Vite + Svelte Flow, reusing the existing canvas,
inspector and comparison components.

It is a project shell over the server: project list, create/open, drop images, save, reload, node
style annotations, Styles search, legacy folder import and zip export. The server owns the SQLite
file and assembles `.atlas.json`; this app sends and receives the document plus asset uploads.

```bash
# from the repository root
bun run db:migrate
bun run dev:server     # http://127.0.0.1:3000
bun run dev:atlas      # http://127.0.0.1:5173; Vite proxies /api
```

`DATABASE_PATH`, `ASSET_DIR` and `BACKUP_DIR` are server settings; see the root `.env.example`.

The tag input uses `GET /api/tags`; aliases are canonicalized by the server. The Styles view is
currently app-local; the Manga shared panel is a later step. The old FSA app is historical source.
