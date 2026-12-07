# Storage inventory and asset GC

**Status: retention + deep GC implemented 2026-12-07.** Both apps have a **存储** panel backed by a
shared platform endpoint. It reports every asset, project links, current-document references and
snapshot references. The panel can prune old snapshots and then deep-clean assets that lost all
references.

## Classification

`GET /api/storage` returns each asset with one of four statuses:

| Status | Meaning | GC |
| --- | --- | --- |
| `live` | Referenced by a current Atlas node/annotation or Manga panel/layer | keep |
| `snapshot` | Not live, but referenced by a project snapshot document or its asset list | keep |
| `linked` | Not live/snapshot, but still has a `project_assets` link | keep |
| `orphan` | No live/snapshot reference and no project link | deleteable |

`POST /api/storage/gc` defaults to a dry run. With `{ "dryRun": false }` it deletes `orphan` asset
files and rows. With `{ "deep": true }` it also removes `linked` resources: stale `project_assets`
links are deleted first, then the asset is removed if no current document/snapshot still references
it. It never removes `live` or `snapshot` resources.

## Snapshot retention

`BACKUP_RETENTION` (default 20, clamped 1–1000) controls how many snapshots each project keeps on
save. The Storage panel can call `POST /api/storage/snapshots/prune` with a `keep` value to apply a
lower retention immediately. Old snapshots are deleted, then the panel's **深度清理** can reclaim
assets that were only referenced by those snapshots.

This is destructive: a pruned snapshot cannot be restored. The panel confirms before pruning; the
default policy still keeps snapshots on every save until the configured count is exceeded. The
panel's keep value applies to that immediate prune; it does not rewrite the `BACKUP_RETENTION`
environment policy for future saves.

If a project document or any snapshot cannot be parsed, the report sets `scanErrors` and disables
both pruning and GC; an incomplete scan is never evidence that an asset is garbage.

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
- Snapshot pruning is global across projects and by count only; there is no per-project retention or
  date-based policy yet.
