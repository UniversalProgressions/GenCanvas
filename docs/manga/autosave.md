# Manga autosave

**Status: implemented 2026-12-06.** Server autosave sits beside the existing local draft. This note
records the policy and the failure/conflict rules so the timing is not re-invented later.

## Two layers

| Layer | When | Purpose |
| --- | --- | --- |
| Local draft (`localStorage`) | 700 ms after the last change | Survive a tab crash in this browser; still offers 恢复草稿 / 丢弃草稿 |
| Server autosave (`PUT`) | 10 s idle after the last change, at most 30 s during continuous editing | Persist the project outside this browser |

Both only run while the page document is dirty. Manual **保存** cancels the pending autosave and saves
immediately.

## State and fingerprint

A server save is skipped when the document content has not actually changed. The client keeps
`lastSavedFingerprint` (from the document returned by the server) and `lastDraftFingerprint` (from the
last localStorage write). A fingerprint is SHA-256 of a canonical JSON form where object keys are
sorted recursively; see `apps/manga/src/lib/document-fingerprint.ts`.

This catches:

- a no-op edit or an input committed with the same value;
- undo that returns to the last saved document;
- a second manual save with no changes;
- restoring a draft without editing it;
- edits that arrive while a PUT is in flight but end up equal to what was saved.

The fingerprint is computed only when a timer fires or a manual save starts, not on every pointer
move. In a non-secure context (no Web Crypto) the canonical string itself is used as the fallback
fingerprint; saves still work.

## Single-flight queue

Only one PUT is allowed at a time.

- A change while a save is in flight keeps `pageDirty` true and schedules another save after the
  response; it does not send a second request with the same revision.
- A manual save waits for an in-flight autosave, then saves the latest document if it is still dirty.
- On success the client only clears `pageDirty` if the live document is still the snapshot that was
  sent. Otherwise it keeps the newer edits dirty and schedules the next autosave.
- Switching projects during a save does not let the old response replace the new project's document;
  the project summary is updated by id, but `manga`/`revision` are only touched when the project is
  still open.

## Snapshots and history

- The server skips the pre-save project snapshot when the PUT carries `autosave: true`. Manual saves,
  Studio **应用**, create, and conflict overwrite still snapshot. This prevents 10-second autosaves
  from cycling the 20-snapshot recovery history.
- Autosave does not add a page-history entry. It updates `revision` and the saved baseline; the page
  history remains the record of local edits.
- Panel Studio keeps its own IndexedDB draft. Its **应用** is still an explicit snapshot save and
  waits for any in-flight page autosave before using the current revision.

## Failure, retry and conflict

- Network/other failure: keep the document dirty and the local draft, show `自动保存失败`, and retry
  after 10 s / 30 s / 60 s. **重试** runs immediately.
- `409 PROJECT_CHANGED`: pause autosave and show a conflict banner. **重新加载** reloads the project
  (discarding local changes after confirmation); **覆盖保存** fetches the latest revision and saves the
  current document over it.
- `beforeunload` still warns while the page is dirty, including while a save is in flight.
- There is no offline write queue and no cross-tab BroadcastChannel; offline autosave ends as the
  local draft, and a second tab resolves through the revision conflict above.

## Tests

- `apps/manga/tests/studio.test.ts` uses Playwright's clock to check: no-op undo produces no PUT,
  a real edit autosaves with `autosave: true` and bumps the revision, and a stale revision pauses with
  the conflict banner.
- `apps/server/tests/server.test.ts` checks that an autosave PUT does not create a snapshot while a
  normal PUT does.
- The fingerprint browser test checks key-order independence and content sensitivity.
