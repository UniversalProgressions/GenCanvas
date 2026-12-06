# The tag vocabulary: source, import and provenance

**Status: source supplied and importer implemented 2026-12-05.** This is a platform-level
document for SD Toolbox (`platform/structure.md`): the vocabulary is shared by the Atlas style
annotations and the Manga app's Styles search. It records where the vocabulary comes from, what its
file contains, how it is imported, and what the app does with a tag that is not in it.

> Relative paths assume the target `docs/` layout. Until the docs move the files are still under
> `prompt-atlas/docs/`.
>
> This is the provenance record the user asked for: a future reader must be able to tell which
> snapshot was used and why.

## 1. Source

| | |
| --- | --- |
| Repository | [DraconicDragon/dbr-e621-lists-archive](https://github.com/DraconicDragon/dbr-e621-lists-archive) |
| Supplied snapshot | [`danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv`](https://github.com/DraconicDragon/dbr-e621-lists-archive/blob/main/tag-lists/danbooru_e621_merged/danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv) |
| Local copy | `data/vocabulary/danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv` (gitignored) |
| Snapshot size | about 8.6 MB, 349,714 rows, no header |
| License | **Unlicense** (public domain), per the repository's GitHub metadata |
| Update cadence | every three months: 1 January, 1 April, 1 July, 1 October |
| Next expected file | `…_2027-01-01_pt20-ia-dd-ed-spc.csv` |
| What is imported | **both sources**: Danbooru `0/1/3/4/5` and e621 `7/8/9/10/11/12/14/15`; `source` records which one |

The file name carries several choices, and each one is deliberate:

- **`pt20`** — tags with at least 20 posts. `pt2`/`pt25`/`pt50` files exist in the archive; `pt20`
  is the current compromise between coverage and size. It will miss obscure artists and very new
  tags, which is why out-of-vocabulary tags are allowed (`atlas/style-annotations.md` §4).
- **`ia`** — includes active aliases.
- **`dd`** — includes Danbooru deleted aliases.
- **`ed`** — includes e621 deleted aliases.
- **`spc`** — for a tag that exists in both services, `post_count` is the **sum** of the Danbooru
  and e621 counts.

**Why the merged file, and what it means.** The supplied file is the archive's merged
Danbooru+e621 autocomplete list, not the Danbooru-only list. Its categories are deliberately offset:
Danbooru keeps `0/1/3/4/5`, e621 starts at `7` and goes up. Tags that exist in both services are
merged into the Danbooru category; e621-only tags live in `7`–`15`. Both sources are imported. The vocabulary table gets a `source` column
(`danbooru` | `e621`), and the tag picker can filter by source. The category number stays the
original merged category; `source` is what makes `7` mean “e621 General” rather than a Danbooru
category.

- **Why the source column?** Because `category = 7` is e621 General, not a Danbooru category.
  Storing the original category without `source` would make the UI and validation lie. With
  `source`, both spaces are explicit.
- **Tags present in both services** are merged into the Danbooru category by the archive; they are
  stored with `source = 'danbooru'`. The file does not retain their e621 category, so a tag that is
  both a Danbooru and an e621 tag is not separately listed under e621. This is a limitation of the
  merged list; the archive's separate folders are the fallback if exact dual membership matters.
- **Pure e621 or pure Danbooru** remains available from the archive's separate folders if a later
  decision needs a different source; the import script takes a file, not a hard-coded URL.

## 2. The CSV, as it is

No header, four columns:

```text
tag,category,post_count,aliases
1girl,0,8483124,"sole_female,1girls"
highres,5,8245053,"high_resolution,high_res,hires"
original,3,1593347,"original_character,/o"
zyrusfluf,8,20,
```

- `tag` — canonical name, underscore-separated, lowercase.
- `category` — the merged list's category space:
  - `0` Danbooru general
  - `1` Danbooru artist
  - `3` Danbooru copyright
  - `4` Danbooru character
  - `5` Danbooru meta (medium tags such as `traditional_media` and `photoshop_(medium)`)
  - `7` e621 general
  - `8` e621 artist
  - `9` e621 contributor
  - `10` e621 copyright
  - `11` e621 character
  - `12` e621 species
  - `14` e621 meta
  - `15` e621 lore
  - `6` and `13` are invalid and do not appear; v1 imports only `0/1/3/4/5`.
- `post_count` — the tag's post count at snapshot time; used for autocomplete ranking, never for
  search correctness;
- `aliases` — a comma-separated, CSV-quoted list. It includes active and deleted aliases; some are
  Danbooru shorthand beginning with `/`; some contain hyphens, parentheses or apostrophes.

**Do not split the alias column by comma.** It is a quoted CSV field and is the main reason the
import uses a real CSV parser (`csv-parse` or equivalent), not `split(',')`.

## 3. Import design

The script lives under `apps/server/src/import/` (or a small `apps/server/scripts/` wrapper) and is
run explicitly:

```bash
bun run vocab:import --file data/vocabulary/danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv
```

It is transactional and idempotent:

1. parse the CSV with a real parser;
2. map each row's category to a source: `0/1/3/4/5` → `danbooru`, `7/8/9/10/11/12/14/15` →
   `e621`; `6`/`13` are invalid and rejected; the original category number is stored as-is;
3. normalize every tag and alias (lowercase, NFKC, whitespace→`_`, trim, collapse repeated `_`);
4. resolve alias collisions with this priority: an exact canonical tag name wins; then the higher
   `post_count`; then `danbooru` before `e621`; then lexicographic order. The alternative is not to
   import a colliding alias at all, but then a user typing it gets no canonical match; the priority
   order is the predictable choice.
5. upsert `vocabulary_tags(name, source, category, post_count, active)`; a tag present in this
   snapshot is `active`;
6. replace the alias rows for this import; a tag missing from the new snapshot is marked
   `active = false`, never deleted;
7. write a `vocabulary_imports` row: source URL (`source_url`), file name, commit SHA (resolved at
   import time when available), license, imported-at, tag count, alias count, Danbooru count, e621
   count;
8. commit.

**Never delete a row from `vocabulary_tags`.** Annotations store tag text in `annotation_tags.tag`
without a foreign key to the vocabulary, so an old annotation keeps working even if the list stops
mentioning its tag; the `active = false` flag is for the autocomplete UI, not for referential
integrity.

The tables it writes (also referenced from `platform/central-storage.md` §6):

```text
vocabulary_imports
  id text pk, source_url text, file text, commit_sha text, license text,
  imported_at integer, tag_count integer, alias_count integer,
  danbooru_count integer, e621_count integer

vocabulary_tags
  name text pk,
  source text not null check (source in ('danbooru', 'e621')),
  category integer not null,          -- original merged category
  post_count integer,
  active integer not null default 1 check (active in (0, 1)),
  import_id text references vocabulary_imports(id)

tag_aliases
  alias text pk, tag text references vocabulary_tags(name),
  import_id text references vocabulary_imports(id)
```

The three tables live in the same SQLite file as the project data in v1. The vocabulary is
re-importable and is the largest fixed part of the file; if its size becomes a problem, moving it to
a separate `vocabulary.sqlite` is an option (read-only, rebuilt from the CSV; project backups exclude
it).

**Do not commit the CSV.** It is 8.6 MB and changes quarterly. `data/vocabulary/` is gitignored;
tests use a small fixture with quoted aliases, a comma inside an alias, Danbooru and e621 categories,
and a colliding alias.

**Commit SHA and provenance.** The repository's GitHub metadata gives the file and the snapshot
date; the exact commit is resolved when the import runs (GitHub API or a supplied `--commit`). If
the network is unavailable, the file name/date is still recorded; a missing SHA is honest, a
guessed one is not.

## 4. How the app uses the list

**Autocomplete** (`GET /api/tags?q=&source=&category=`):

- SQLite `LIKE 'q%'` on canonical names and aliases (the table is small enough for a scan; add a
  dedicated prefix index if it ever matters). Escape `%`/`_` in the query and use `ESCAPE '\'`;
  underscores are part of tag names.
- order by `post_count` descending, then name;
- `source` filters `danbooru` / `e621` / both; `category` is interpreted in that source's category
  space;
- for annotation tags, offer Danbooru `0`/`5` and e621 `7`/`14` (plus e621 `12`/`15` if species/lore
  are wanted); for artist subjects, offer Danbooru `1` and e621 `8`;
- the response includes the canonical name, source, category and post count, so the UI can show a
  badge.

**Canonicalization** is server-side on annotation save and on search:

- exact tag → itself;
- alias → canonical tag;
- no match → the normalized input is stored as an out-of-vocabulary tag.

**Search** uses the vocabulary for aliases and facet categories, but not as a gate: a query term
that is not a tag can still match a note, prompt excerpt or subject name. Tag-name matching is
token/prefix based, so `paint` finds `oil_painting` without the list having a `paint` tag
(`atlas/style-annotations.md` §5).

**Category policy for annotations:**

- `tags` — general (`0`) and meta (`5`); the latter is where medium tags live;
- `subject.artistTag` — artist (`1`) only;
- copyright (`3`) and character (`4`) are not offered, because the feature is about style, not
  about identifying a work. They remain in the table for completeness and future use.

**Out-of-vocabulary tags** are allowed and displayed with a "not in the list" hint. This is a
deliberate consequence of `pt20`; blocking them would make the catalog wait for the next snapshot.

## 5. Updating the vocabulary

Quarterly, after the archive publishes a new merged file:

1. download the new `danbooru_e621_merged_YYYY-MM-DD_pt20-ia-dd-ed-spc.csv`;
2. run `bun run vocab:import --file …`;
3. check the `vocabulary_imports` counts (`tag_count`, `alias_count`, `danbooru_count`, `e621_count`)
   against the previous row; a large drop is a reason to stop and inspect, not to proceed;
4. spot-check aliases and a category in each source (`traditional_media` should be Danbooru meta;
   `canine` should be e621 species);
5. record the new file/date/SHA in the table in §1 of this document, and add a dated entry to §8;
6. annotations are untouched. If a tag was renamed through an alias, a maintenance pass can rewrite
   `annotation_tags.tag` to the canonical name; it is optional and does not block the import. Remember
   the merged-file limitation: a tag present in both services is stored once with `source = 'danbooru'`.

**What is not automated:** the archive is not polled from the server. The import is a deliberate
maintenance action, so a new snapshot cannot change search results or autocomplete under the user's
feet.

## 6. Deliberately not used

- **The live Danbooru/e621 APIs** — network, rate limits, privacy and a failure mode for a local app.
- **The archive's separate pure-service files** — the merged file is the source. If exact e621
  membership for a tag that also exists in Danbooru ever matters, the separate folders are the
  fallback, not a second import path.
- **Tag implications** (`oil_painting` → `traditional_media`) — not imported. The token index
  already makes `paint` find `oil_painting`; an implication graph would be another source of
  surprising matches.
- **Chinese translations/labels** — notes carry Chinese; tags stay canonical English. A later
  label table could make `油画` find `oil_painting` at the tag level, but v1 relies on the note.
- **Automatic prompt tagging** — the prompt is `promptExcerpt`; the author curates the tags.

## 7. Tests

- a fixture CSV with: quoted aliases containing a comma; an alias colliding with a canonical tag;
  all five Danbooru categories plus e621 categories `7/8/12/14/15`; a slash shorthand; a blank
  alias field; a tag with zero aliases;
- import twice: the second run is idempotent (same tag/alias counts, no duplicates);
- a tag missing from the second fixture is `active = false`, not deleted;
- alias canonicalization: exact tag beats alias; colliding aliases resolve by the documented
  priority (including cross-source);
- autocomplete: prefix, ordering by `post_count`, source/category filter;
- out-of-vocabulary: an annotation with an unknown tag saves, reads marked, and is searchable.

## 8. Dated log

- **2026-12-05** — source first chosen and inspected as the Danbooru-only
  `danbooru_2026-10-01_pt20-ia-dd.csv`, then the user supplied the merged
  `danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv` (8.6 MB, 349,714 rows). The merged file
  was inspected: no header, four columns, Danbooru categories `0/1/3/4/5`, e621 offset categories
  `7/8/9/10/11/12/14/15`, `spc` post counts summed for tags present in both. It now lives at
  `data/vocabulary/…` (gitignored). The user chose to import **both sources**; `vocabulary_tags`
  gets a `source` column, and the tag picker filters by source. The importer was implemented and
  exercised against a scratch database: 349,714 tags, 88,362 aliases, 0 skipped, about 7 seconds.
