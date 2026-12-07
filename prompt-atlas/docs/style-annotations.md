# Style annotations on Atlas nodes

**Status: Phase 1b core implemented 2026-12-05.** This is the style feature of the GenCanvas product (`../platform/structure.md`): annotations live on **Atlas nodes**, and a shared
**Styles** view searches them across projects for both the Atlas and Manga frontends. The storage and
server design is in `../platform/central-storage.md`; the tag vocabulary is in `../vocabulary.md`.

> Relative paths assume the target `docs/` layout from `structure.md`. Until the phase 1 move the
> files are still under `prompt-atlas/docs/`; the content is the same.

## 1. The problem, stated without the word "card"

The user explores prompts until a style appears: a painter's handling, a brush texture, a medium.
Weeks later the features are remembered and the name is not, and neither is the project that held
the exploration. The GenCanvas product needs to answer two questions:

1. **How many annotated nodes does each project have?** (and which projects have any)
2. **Which nodes' style descriptions match these keywords?**

So the unit is the **node**. There is no separate catalog, no card, and no second document type. A
style note is a property of the node it was found on, and the project is where the node lives. That
also solves the "which project was it?" problem structurally: the annotation cannot be separated
from its project.

## 2. What an annotation is

One annotation per node, with:

| Field | Meaning |
| --- | --- |
| `note` | the user's own description, in their language; the recall cue that survives forgetting the name |
| `promptExcerpt` | the prompt fragment that reproduces the style; optional, pre-filled from the node's positive prompt |
| `tags` | Danbooru or e621 tags describing the style, chosen from the imported vocabulary (or entered as out-of-vocabulary) |
| `subjects` | zero or more named style subjects: an artist, a material/brush style, or something else |

A node can have **several subjects**. A prompt that mixes two artists is one annotated node with
two `artist` subjects, not two cards. A "brush texture" that is not an artist is a `material`
subject with no artist tag. The tags describe the annotation as a whole; they are not per-subject
in v1.

The node's existing `note` (the journal note: why this node exists) stays separate. The style note
is structured and searchable; the journal note remains the free-form commentary it always was.

**Subjects**

```jsonc
{ "kind": "artist" | "material" | "other", "name": "…", "artistTag": "…", "note": "…" }
```

- `artist`: a painter/illustrator; `artistTag` is the Danbooru artist tag (category 1) or e621
  artist tag (category 8) when one exists. `name` is the display name and may be the only thing known.
- `material`: a medium or brush style with no artist (`oil_painting`, `watercolor`, `thick_paint`).
  `artistTag` is empty.
- `other`: anything else worth naming; `artistTag` is empty.

An annotation is valid when at least one of `note`, `promptExcerpt`, `tags` or `subjects` is
non-empty. An empty annotation is not stored.

## 3. Storage and lifetime

The tables are in `../platform/central-storage.md` §6:

- `node_style_annotations` — one row per `(project_id, node_id)`, with `note`, `prompt_excerpt`,
  `detached_at`, timestamps;
- `annotation_tags` — one row per `(annotation_id, tag)`; normalized tag names, no FK to the
  vocabulary;
- `annotation_subjects` — ordered rows (`kind`, `name`, `artist_tag`, `note`).

The database is SQLite, so there is no `text[]`. Tags are a join table: exact AND is a
`GROUP BY annotation_id HAVING count(distinct tag) = N`, and tag facets group by `tag`. The tag
text has no foreign key to the vocabulary, so a tag disappearing from the list never breaks an old
annotation.

Rules:

- **The node must exist in the saved Atlas document.** An annotation on a node that has never been
  saved is refused with `NODE_NOT_FOUND`; the UI offers to save the project first. This avoids
  annotations pointing at ids the server has never seen.
- **Annotation edits do not touch the project document or its revision.** They are their own API
  calls, so annotating does not require saving the canvas and does not conflict with a canvas save.
- **Deleting a node detaches its annotation.** A project save marks annotations whose `node_id` is
  no longer in `document.nodes` with `detached_at`, and clears `detached_at` if the id comes back.
  Search excludes detached annotations. Nothing is hard-deleted by a save; an accidental node
  deletion can be recovered by restoring the node.
- **Deleting an annotation explicitly** (the editor's Delete, with confirmation) is a hard delete.
  The project JSON snapshot written before the delete preserves the previous state, so
  `project:restore` can bring it back (`../platform/backups.md`).
- **Deleting a project** is a soft delete; annotations remain on the row but are excluded from
  search and export.
- **Concurrent edits** are last-write-wins in v1. The editor shows `updatedAt`; there is no
  per-annotation revision. There is one user, so this is not a merge problem yet.

## 4. Tags

- Tags are **Danbooru or e621 names**, normalized: lowercase, NFKC, whitespace→`_`. The vocabulary
  row records `source` (`danbooru` | `e621`) and the source's original category.
- The tag input autocompletes from the imported vocabulary (`GET /api/tags?q=&source=&category=`),
  ordered by `post_count`, filtered by source and category. For `tags`, the UI offers Danbooru
  general/meta (`0`/`5`) and e621 general/meta (`7`/`14`); e621 species/lore (`12`/`15`) are
  available when the user wants them. For a subject's `artistTag`, it offers Danbooru artist (`1`)
  and e621 artist (`8`). Copyright/character tags are not offered.
- **Out-of-vocabulary tags are allowed and marked.** They are stored normalized and are searchable;
  the UI shows a "not in the list" hint. The pt20 source list misses obscure artists and newer
  tags, and a hard refusal would make the catalog a slave to the update schedule. The source badge
  (Danbooru/e621) is shown next to the tag so the namespace is never ambiguous.
- **Aliases are canonicalized on save.** If the user types an alias, the server stores the
  canonical tag and returns it; the editor shows the canonical name. An unknown alias is stored as
  typed (out of vocabulary).
- Tags are not the raw prompt. The raw prompt belongs in `promptExcerpt`; the input offers prompt
  tags as suggestions, but nothing is added automatically. `(masterpiece:1.2)`, LoRA syntax and
  weights are prompt text, not tag names.

## 5. Search

The search page is the second half of the feature.

**Filters**

- `q` — free text. Whitespace-split, **AND**. Each term matches:
  - `note` and `promptExcerpt` (substring; Chinese works this way);
  - a subject's `name` or `artistTag`;
  - a tag name, token, or alias. `annotation_tags.tag` is matched with `LIKE`; for a term like
    `paint`, the server also matches the `_`-separated token (`painting`) by prefix, so it finds
    `oil_painting` and `digital_painting`; a clicked tag chip is exact. Escape `%` and `_` in the
    user term and use `ESCAPE '\'`: `_` is part of tag names, not a wildcard.
- `tags` — exact tag names, **AND**. A tag chip is the precise form of the same filter.
- `projectId` / `collectionId` — scope; a collection includes its descendants.
- Results exclude detached annotations and soft-deleted projects.

**Counts and facets**

- `counts.nodes` — matching annotated nodes;
- `counts.projects` — distinct projects represented;
- `projects[]` — `{ id, name, count }`, the per-project breakdown the feature exists for;
- `facets.tags` — tag frequencies in the current result;
- `facets.subjects` — subject names/artist tags in the current result;
- `facets` are computed with the other filters applied, so clicking one narrows the set.

**Ordering and paging**

Newest annotation first, then project/node name. `limit`/`offset`; the style page uses a page size
of 50. Relevance scoring is deliberately simple; facets do the narrowing.

**Examples**

| Query | Expected |
| --- | --- |
| `plump` | nodes tagged `plump`, or whose note/subject contains it |
| `paint` | nodes tagged `oil_painting`, `digital_painting`, `painterly`; token prefix, not an exact tag |
| `paint plump` | nodes matching both terms (AND) |
| `油画` | nodes whose Chinese note/subject contains it |
| artist subject filter (chip) | nodes with that artist subject; exact |

The `artist:` syntax is not a v1 grammar. The UI expresses it as a subject filter; if a raw query
syntax is added later, it maps to the same filters.

**Chinese text**

SQLite `LIKE` on `note`, `promptExcerpt` and subject names. No Chinese word segmentation in v1:
the data is small, and substring matching is what the recall use case needs. If the table grows to a
scale where this is too slow, FTS5 or a separate search index is an additive change; FTS5's Chinese
tokenization is weak, so `LIKE` is the v1 default.

## 6. API

The routes are listed in `../platform/central-storage.md` §7. The annotation is an Atlas-only
route (`/api/atlas/projects/:id/nodes/:nodeId/annotation`); the Atlas feature route assembles and
saves the relational graph, while platform owns the project row. The annotation payload:

```jsonc
PUT /api/atlas/projects/:projectId/nodes/:nodeId/annotation
{
  "note": "欧美画师，人体写实，油画质感，人物偏丰满。",
  "promptExcerpt": "by artist_name, oil painting, realistic, plump, …",
  "tags": ["oil_painting", "realistic", "plump"],
  "subjects": [
    { "kind": "artist", "name": "…", "artistTag": "artist_name", "note": "" },
    { "kind": "material", "name": "thick oil paint", "artistTag": "", "note": "" }
  ]
}
```

Response: the stored annotation with canonical tags, server timestamps and `detachedAt: null`.
`DELETE` removes it. `GET /api/atlas/projects/:id/annotations` returns active annotations for the
project; `GET /api/atlas/projects/:id` (the Atlas document) also returns the per-node summaries used
for the canvas badges.

Search:

```jsonc
GET /api/styles/search?q=paint&tags=oil_painting&projectId=…&limit=50
{
  "counts": { "nodes": 12, "projects": 3 },
  "projects": [{ "id": "…", "name": "2026-09-oil-study", "count": 5 }],
  "facets": {
    "tags": [{ "tag": "oil_painting", "count": 9, "source": "danbooru", "category": 5 }],
    "subjects": [{ "name": "…", "artistTag": "…", "count": 4 }]
  },
  "nodes": [
    {
      "annotationId": "…",
      "projectId": "…", "projectName": "…",
      "nodeId": "…", "coverHash": "…",
      "note": "…", "promptExcerpt": "…",
      "tags": ["oil_painting", "plump"],
      "subjects": [{ "kind": "artist", "name": "…", "artistTag": "…" }],
      "updatedAt": "…"
    }
  ]
}
```

## 7. UI

**Phase 1b implementation.** The editor is a separate floating style panel in `apps/atlas` rather
than a section inside `NodeDetails`; it loads the annotation on selection, offers tag autocomplete,
subjects and save/delete. The Styles page is Atlas-local and uses a flat result list; moving the
panel and page into `web-common` for the Manga app is a follow-up. The behavior below is the target.

**Node inspector.** A "风格标注" section in `NodeDetails`, collapsible like the heavy sections:

- note textarea;
- tag input with autocomplete and chips; out-of-vocabulary chips are visually marked;
- prompt excerpt, pre-filled from the node's positive prompt, editable;
- subjects list: add artist/material/other; artist subjects have their own tag input;
- Save / Delete; dirty state; errors in a notice;
- `updatedAt` shown; no author, because there is one user.

**Node badge.** A small badge when the node has an active annotation; a count of subjects/tags is
not needed on the tile. Clicking selects the node and opens the inspector.

**Styles view.** A component intended for `packages/web-common`, hosted by both frontends; it is
not a modal over the Atlas canvas. Phase 1b ships it in `apps/atlas` only:

- search box, tag chips, project/collection filter;
- summary line: "12 nodes in 3 projects";
- per-project count chips;
- results grouped by project, each with cover, note snippet, tags, subjects, "Open node";
- facets for tags and subjects;
- empty state explains what an annotation is and how to add one;
- opening a result loads the project (the normal project-open path) and focuses the node; if the
  node is gone or detached, a notice says so and the result is refreshed.

**Project dashboard.** The Atlas app's Library shows `annotated / total nodes`, the last annotation
time, and a link that opens Styles filtered to that project. A project with zero annotations still
appears; the feature is about how many, including zero.

**Manga.** v1 does not annotate Manga pages. The Manga placeholder does not host Styles yet; the
shared panel moves there with M1. It will search, copy tags/prompt excerpts, and (phase 3) link the
Atlas projects it used. It does not load
the Atlas canvas. Annotating Manga pages/panels is a later generalization, not part of this model.

**Unsaved nodes.** The annotation editor checks whether the node exists in the saved Atlas document. If it
does not, it says so and offers "Save project, then annotate"; it does not create an annotation
against an id the server cannot verify.

**Navigation.** Each frontend has its own shell and routes; Styles is a shared page/panel in both.
Deep links are per app (`/atlas/projects/:id`, `/manga/projects/:id`, `/atlas/styles?q=`), and the
server serves each SPA's fallback. Cross-app links open the other app in a new tab.

## 8. Export

Annotations travel beside the Atlas document in the export zip, so the Atlas format stays version
1:

```text
<project>/
  <project>.atlas.json
  annotations.json
  assets/…
```

```jsonc
{
  "format": "prompt-atlas-annotations",
  "version": 1,
  "annotations": [
    {
      "nodeId": "batch-…",
      "note": "…",
      "promptExcerpt": "…",
      "tags": ["oil_painting", "plump"],
      "subjects": [{ "kind": "artist", "name": "…", "artistTag": "…", "note": "" }],
      "updatedAt": "2026-12-05T…Z"
    }
  ]
}
```

- Only active (non-detached) annotations are exported, and only for `kind = 'atlas'` projects.
- On import, annotations are matched by `nodeId`. An annotation for a node the document does not
  contain is reported and skipped; the import is not aborted.
- `updatedAt` is informational; the server sets new timestamps on import.
- A legacy `.atlas.json` without `annotations.json` imports with no annotations, which is correct.

The format is separate from the Atlas document because annotations are edited independently of the
canvas save; the tables are in `../platform/central-storage.md` §6 and the save/open flow in §7. Only the Atlas app edits them; the Manga app
only reads them through Styles. If it ever becomes one format, that is a
versioned change, not a silent key.

## 9. Edge cases

| Case | Behaviour |
| --- | --- |
| A prompt mixes two artists | one annotation, two `artist` subjects; tags describe the whole node |
| A style is a brush/material, not an artist | a `material` subject with an empty `artistTag`; tags carry the medium names |
| The artist has no vocabulary tag | `name` is enough; `artistTag` empty; search matches the name |
| The node has no readable prompt | `promptExcerpt` is empty; note/tags/subjects still work |
| A tag disappears from the vocabulary | the annotation keeps the text; it reads as out-of-vocabulary; search still works |
| A node is deleted | annotation detaches; search excludes it; restoring the node id reattaches |
| A project is deleted | soft delete; search and export exclude it; the row remains |
| Two tabs edit the same annotation | last write wins; `updatedAt` shows the change; no merge UI |
| The node id is reused | the detached annotation reattaches on the next project save; ids are stable by design |
| The project has unsaved canvas changes | annotation saves still work for nodes already in the server document; unsaved new nodes need a project save first |

## 10. Not in v1

- Per-subject tags (each artist's own tag set); the current tags are node-wide.
- Counting "how many artists match" as the primary number; the primary count is nodes. Subject
  facets give the artist breakdown.
- Automatic tagging, prompt parsing into tags, embeddings or visual similarity.
- Annotation history/audit; timestamps only.
- Multi-user attribution; the service is single-user.
- Manga annotation targets. v1 is Atlas-node-only; the Manga tool consumes the search.
- A detached-annotation maintenance UI; the data is kept, the UI can come later.

## 11. Acceptance

- In an Atlas project, a node can be annotated from the inspector with a note, tags, a prompt excerpt and one or more
  subjects; reopening the project shows the same annotation and a node badge.
- The global Styles view searches across Atlas projects by a tag (`plump`), a tag stem (`paint`), and a Chinese
  note term (`油画`), and shows node and per-project counts.
- Clicking a result opens the Atlas project and focuses the node.
- Deleting a node detaches its annotation; restoring the same node id reattaches it.
- A project export contains `annotations.json`; importing that zip restores the annotations; a
  legacy project without the file imports with none.
- The annotation API refuses a node that is not in the saved document, and the UI explains why.
- The vocabulary's out-of-vocabulary path is exercised: an unknown tag saves, displays marked, and
  is searchable.

## Detached annotation management (2026-12-07)

When a saved Atlas document no longer contains an annotated node, its annotation stays in
`node_style_annotations` with `detached_at` set. The automatic behavior when the same node returns is
unchanged. The Atlas header now also exposes **归档标注**:

- lists the current project's detached annotations with note, prompt excerpt, tags, subjects and
  detached timestamp;
- lets the user choose any current node and restore the annotation there, preserving the annotation
  id, tags and subjects;
- lets the user delete a detached annotation;
- snapshots before both restore and delete, like other annotation mutations.

Restoring to a node that already has an annotation is rejected. The API is
`GET /api/atlas/projects/:id/annotations/detached` and
`POST /api/atlas/projects/:id/annotations/:nodeId/restore` with `{ targetNodeId }`.
