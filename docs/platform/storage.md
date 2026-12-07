# Storage inventory and asset GC

**Status: first slice implemented 2026-12-07.** Both apps have a **存储** panel backed by a shared
platform endpoint. It reports every asset, project links, current-document references and snapshot
references; cleanup only touches assets that are provably unreferenced.

## Classification

`GET /api/storage` returns each asset with one of four statuses:

| Status | Meaning | GC |
| --- | --- | --- |
| `live` | Referenced by a current Atlas node/annotation or Manga panel/layer | keep |
| `snapshot` | Not live, but referenced by a project snapshot document or its asset list | keep |
| `linked` | Not live/snapshot, but still has a `project_assets` link | keep |
| `orphan` | No live/snapshot reference and no project link | deleteable |

`POST /api/storage/gc` defaults to a dry run. With `{ "dryRun": false }` it deletes only `orphan`
asset files and rows. It does **not** rewrite snapshots or remove project links, so `snapshot` and
`linked` resources stay available for recovery and inspection.

## Why snapshots block deletion

Snapshots are the recovery source (`docs/platform/backups.md`). The report scans every snapshot's
document and `assets` list. A derived font subset used only by an older snapshot is therefore
`snapshot`, not `orphan`; deleting it would make that snapshot incomplete. A future retention
policy that prunes snapshots can make those assets eligible later, but that is a separate decision.

## UI

- Atlas header → **存储**
- Manga header → **存储**

The panel shows totals, per-project linked/snapshot bytes, the largest assets and their statuses, and
a **清理孤儿资源** action. Missing database files are surfaced separately.

## Limits

- Untracked files on disk that have no `assets` row are not reported/deleted yet.
- The panel is read-heavy: it assembles all current project documents and parses every snapshot.
  It is intended for local/personal project counts, not a hot path.
- Asset-store garbage collection is synchronous; a large store would benefit from a background job.
