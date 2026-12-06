# Wiring an app to its server

> **Current again, 2026-12-05.** SD Toolbox (the merged Prompt Atlas + Manga Editor) is moving to a
> client/server design for central storage, node style annotations and the Manga editor
> (`docs/platform/structure.md`, `prompt-atlas/docs/central-storage.md`). Two frontends
> (`apps/atlas`, `apps/manga`), one `apps/server` composed from `platform`/`atlas`/`manga` Elysia
> plugins, and the `shared`/`web-common` packages. Both apps follow this document, and traps 2 and 3
> are live constraints rather than history: one TypeScript version, one Elysia, and each app imports
> the composed `App` type with `import type` only.
>
> **Phase 1a implementation note (resolved).** Eden is used: `packages/web-common/src/client.ts` is a
> thin `treaty<App>` wrapper. The duplicate-Elysia failure came from two `@types/bun` peer contexts
> (1.4.2 and 1.4.5). Pinning `@types/bun` to 1.4.5 in the root, server and web-common, plus the
> documented `paths` aliases in `apps/atlas` and `packages/web-common`, gives Eden and the server one
> Elysia type. `apps/atlas/tsconfig.guard.json` excludes the client boundary so Bun globals are still
> caught in components (trap 3).

## Elysia 2, TypeBox and drizzle-typebox (2026-12-05)

The official Elysia integration page for Drizzle is written for **Elysia v1**; the `next` page
describes the v2 arrangement. The relevant facts:

- **Elysia v2 declares `typebox >= 1.3.0` as a peer dependency** (the package is `typebox`, not
  `@sinclair/typebox`).
- The legacy recipe converts a Drizzle schema to Elysia validation with `drizzle-typebox`; that
  generator was built around `@sinclair/typebox` 0.x, so a v2 app can end up with two TypeBox
  symbol spaces. The visible failure is `Type instantiation is possibly infinite`, or schema
  validation that silently disagrees.
- For a v1 project the page recommends pinning `@sinclair/typebox` to the minimum version Elysia
  uses (an `overrides` entry), and always declaring the generated schema in a variable before
  composing it (`const _createUser = createInsertSchema(...)`), because nesting the generator call
  directly causes a circular type instantiation.

**Our decision:** pin Elysia **1.x** for the build, and **do not use `drizzle-typebox` at all**. DB
schema and API validation have different jobs here: the API speaks `.atlas.json` documents,
annotation commands, and discriminated `kind` values, not table rows. Elysia `t` (or a Standard
Schema validator) validates the API; Drizzle's inferred types stay inside `apps/server` repositories.
This decouples the Elysia/TypeBox version from Drizzle entirely.

When/if Elysia 2 is adopted, it is a dedicated upgrade: move to `typebox` 1.3+, remove the
`@sinclair/typebox` override, and re-audit every `t` schema. Do not combine that upgrade with a
feature change.

Reference: [Elysia — Drizzle integration](https://next.elysiajs.com/integrations/drizzle/).

## Overview

How a tool's front end reaches its back end, why it is done this way, and what will cost
you an afternoon if you do not know it. Written for SD Toolbox (originally Prompt Atlas), kept
general enough to copy: the next tool in this toolbox should get its front end and back end joined the same
way, and three of the four traps are properties of the toolchain rather than of this
tool.

**Everything here describes Elysia 1.x** — `1.4.30`, with Eden `1.4.9`, under Bun `1.4.2`
and the two-TypeScript arrangement the guide was written under. SD Toolbox now targets one
TypeScript 6, but traps 2 and 3 are kept because a second compiler reintroduces them. The versions belong up front
because a major bump can invalidate nearly every specific claim below, and because it is
worth knowing whose claim each one is. The property chain is Eden's behaviour. The optional
`typescript` peer is Elysia's packaging. "An override does not
reach a peer" is Bun's installer rather than either of them. So when Elysia 2 arrives,
read the traps as leads to re-measure rather than as findings.

## The shape

The shape is one server, one shared contract, and one or more frontends:

| Package | Is | Holds |
| --- | --- | --- |
| `shared` | plain TypeScript, no runtime assumptions | the types both sides speak, the metadata parser, `hashBytes` |
| `server` | Elysia on Bun | the database/disk, JSON and bytes |
| `apps/atlas`, `apps/manga` | Svelte 5 + Vite, browser only | the editors and a typed client |
| `web-common` | Svelte + TypeScript, browser only | the API client, project/Styles UI, i18n, shared primitives |

Every frontend and the server depend on `shared`; the frontends also depend on `server` **for its
types only**. That last edge is what makes the client typed rather than hand-written, and it is
the edge that causes both traps below.

```mermaid
flowchart LR
    Eden["Eden client - JSON calls"] --> Origin["the page's own origin<br/>/api/..."]
    Img["img src - the bytes"] --> Origin
    Origin -->|"dev: Vite proxies /api"| Server["Elysia on Bun"]
    Server --> Disk[("images on disk")]
```

## One origin, and the app never learns a host

Everything the app asks for, it asks of the origin that served the page. Covers are
`<img src="/api/atlas/asset/<hash>">`, assembled by `displayUrl()` from the same constant
the client uses, and calls go to a client whose base is the tool's segment. Nothing in the
app knows a port number.

In development that works because Vite proxies the prefix:

```ts
// app/vite.config.ts
const apiPort = process.env.PORT ?? '3000'
server: { proxy: { '/api': { target: `http://localhost:${apiPort}`, changeOrigin: true } } }
```

The port is the same `PORT` the server reads, so moving the API moves the proxy with it.
`vite preview` comes along for free — `preview.proxy` defaults to `server.proxy` in Vite 8,
and a preview build answered the same `/api` calls when measured. What is still to build is
a real deployment: the same server should hand out the built app, so the relative URL keeps
resolving and needs no second configuration.

The payoff is that there is exactly one place a URL is decided, and it is not a constant
in the bundle. No CORS, no `VITE_API_URL`, no difference between development and
production.

## The typed client

`@elysiajs/eden` turns the server's own type into a client. `server/package.json` has to
point at its entry (`"exports": { ".": "./src/app.ts" }`) and `app.ts` has to end with
`export type App = typeof app` — without method chaining on the server, that type is
empty.

```ts
// app/src/lib/api/client.ts
export const client = treaty<App>('');
```

The empty base is deliberate: calls then resolve against the document, which is what
makes the proxy above do its job.

**The chain is the route; the prefix is the base.** Eden 1.x builds a URL out of the
property chain *plus* the base it was given, so a route declared as `/import/scan` becomes
`client.import.scan`, and where it lands is decided by the base:

```ts
// app/src/lib/api/client.ts
export const API_PREFIX = '/api/atlas';
export const client = treaty<App>(API_PREFIX);

await client.import.scan.post({ dir })   // POST /api/atlas/import/scan
```

This is why a tool's routes carry **no prefix of their own**, and it stops being cosmetic
the moment a second tool exists. A `/api` on the routes pushes it into every chain —
`client.api.import.scan` — and merging the tools' backends into one server later would push
the tool's segment in as well: `client.api.atlas.import.scan`, one level deeper and with a
bracket, because tool names have hyphens. Prefix-free routes plus a base in the client put
the segment in exactly one place, and leave a type that does not change when the URL does.

The segment has to be the same string on both sides, which is why the client test drives
the real routes through a base built from that constant: if the two ever stop agreeing, the
test is what says so.

Eden returns `{ data, error, status, response, headers }` rather than throwing. `error` is
an `EdenFetchError` carrying `.status` **and `.value`**, the parsed body.

**The server is a types-only dependency of the app**, and that is enforced rather than hoped
for. `vite.config.ts` resolves `prompt-atlas-server` to a path that does not exist, so a value
import fails the build — `[UNLOADABLE_DEPENDENCY]`, naming the file and the line — while a
type import, erased before the bundler ever sees it, is untouched: the built bundle is
byte-identical with the alias in place. The check has to be the build, because nothing earlier
notices. Measured, with a value import added: both svelte-check configs report zero errors —
the file is *allowed* to import the server — and a build without the alias **succeeds**,
quietly putting Elysia in the browser bundle, 309 kB of JavaScript becoming 601 kB. So the
app's `check` ends with `vite build`.

The same instinct applies one layer in: `shared` sets `"lib": ["ESNext"]`, so the DOM is not
in its program and `document` in that package is `TS2584` rather than a mistake that reaches
the server. Both packages run in Bun, and `fetch` and `crypto` still arrive through
`bun-types`.

## The bytes stay plain URLs

Eden covers the JSON calls and nothing else. Every image the browser renders is an
`<img>` pointing at `/api/atlas/asset/<hash>`, which is why a cover can stream in without
the app ever holding it in JavaScript.

That route needs no token, and the reason is worth keeping: the server registers only
paths **it has itself read**, keyed by hash, so a request cannot name a path — it can only
name a hash the server already knows about. Content addressing then makes
`cache-control: immutable` honest: those bytes cannot change.

## Why a foreign page cannot drive it

The API listens on localhost with no token, which raises an obvious question: a page the
user visits could send it requests. Measured, it cannot — and both reasons are worth
keeping.

- **A JSON body cannot leave a foreign origin.** `Content-Type: application/json` is not a
  CORS "simple request", so the browser preflights it first. Nothing in the server answers a
  preflight — no response carries `access-control-*` — so the real request is never sent.
- **A non-JSON body is refused before the handler runs.** The same body sent as
  `text/plain` *is* a simple request and does arrive, and dies in validation instead:
  `Expected property 'dir' to be string but found: undefined`. Nothing was parsed, so
  nothing happened.

The server half of both was measured with `curl`; the browser half is ordinary CORS
behaviour. Both are load-bearing and both are easy to remove by accident — adding
`@elysiajs/cors` for convenience, or teaching a write route to accept form-encoded bodies,
would take away both at once. That matters most for the routes that change files, so it is
worth a test when `save` lands and the first of those exists.

## Trap 1: a wrong path and a real refusal look identical

A mis-built path is a 404. So is a legitimate refusal. An assertion like
`expect(error?.status).toBe(404)` therefore passes whether the client works or not — a
green test that proves nothing, and the kind that survives review.

Two habits fix it:

- **Assert a positive fact about the body.** The server writes its own codes
  (`ASSET_UNKNOWN`, `PROJECT_NOT_OPEN`, …), so
  `expect(error?.value).toMatchObject({ code: 'ASSET_UNKNOWN' })` fails when the path
  missed, because the body is then Elysia's default `NOT_FOUND`.
- **Test the client where it can fail.** The server's lane drives routes through
  `app.handle` with hand-written paths, so it can never notice a client that builds the
  wrong URL. Only a test that goes *through the client* can. Eden lets you do it without
  sockets by injecting the fetcher:

```ts
const fetcher = ((input, init) => app.handle(new Request(input, init))) as typeof fetch;
const client = treaty<App>('http://atlas.test', { fetcher });
```

Both were needed here: the four client tests were each seen to fail when the base grew a
second `/api`, and the refusal test only started failing after it read the code out of the
body.

One thing to know before writing such a probe: `handle` is not host-agnostic. A single-label
host made **every** route answer 404 — `http://x/api/atlas/ping` failed while
`http://localhost/...`, `http://127.0.0.1/...` and `http://example.com/...` all worked. The
server's own tests use `localhost`, which is why they never noticed. Use a realistic host, or
spend an hour wondering why nothing routes.

## Trap 2: two TypeScript compilers mean two Elysias

The repo runs `tsc` 7 everywhere except the app, which stays on 6 because `svelte-check`
refuses 7. Elysia 1.x declares `typescript` as an **optional peer**, and Bun makes one
install per peer combination — so the app resolves Elysia 1.4.30 from one directory and the
server resolves the same version from another. Two paths in one program are two different
types, and Eden checks that your `App` really is an Elysia:

```
Type 'Elysia<"/api", ...>' does not satisfy the constraint 'Elysia<any, ...>'
```

What the app does **not** need is `elysia` in its own `package.json`. Eden declares it as a
required peer, so Bun puts a copy in the app's context whether or not the app asks for one
— and that copy is the one built against the app's TypeScript, which is where the
duplication comes from at all. Listing it changes nothing about the duplication, and only
suggests the app depends on Elysia, which it does not: it depends on Eden and borrows
Elysia's types through the alias below. Removing it was measured to leave the app's
typecheck passing either way, because `paths` is consulted before `node_modules`.

The fix for the type mismatch itself is one line in the app's tsconfig, naming the copy the
server actually runs:

```json
"paths": { "elysia": ["../server/node_modules/elysia"] }
```

Things worth knowing before reaching for something cleverer:

- A root `overrides` entry pinning that optional peer **does nothing** — measured on Bun
  1.4.2, which reports "no changes". Overrides reach dependencies and not peers.
- Check the duplication with `ls -d node_modules/.bun/elysia@*` — one line per install.
- Eden never imports Elysia at runtime, so this alias changes what the editor sees and
  nothing about the bundle.
- Removing the alias is a good way to confirm the diagnosis: the constraint error comes
  back immediately.

The guard in trap 3 does **not** make this alias redundant, which is worth knowing before
someone notices that the guard's program contains no Elysia and concludes the alias can go.
Measured with the alias disabled: the ordinary config reports the constraint error twice,
while the guard still passes — because the guard is clean only for as long as it excludes
`lib/api/client.ts`, and that file is exactly the one that needs the alias. The guard inherits
the alias and does nothing with it.

## Trap 3: importing the server's type brings Bun into the app's program

Elysia's type definitions reference `bun-types`, and importing the server package at all —
`App` for the client, or the real `server` for the client's test — pulls them into the app's
program. Measured: 28 `bun-types` files with such an import and 0 without, so this cannot
be quarantined in one module; the client's own test reopens it. Whatever the app's
tsconfig `types` array says, from that moment on:

- `Bun.file()` in a component **typechecks** and then fails in the browser.
- `fetch` is Bun's `fetch`, so a plain function is no longer assignable to it — Bun's
  carries a `preconnect` static. That is why the fetcher above needs a cast.

The chain, because no tsconfig setting can stop it and it is worth knowing why:

1. `elysia/dist/universal/server.d.ts` opens by importing `Serve` from `'bun'`.
2. TypeScript resolves the specifier `'bun'` the way it resolves any module, finds no
   `node_modules/bun`, and lands on `@types/bun`.
3. `@types/bun/index.d.ts` is one line: `/// <reference types="bun-types" />`.
4. `bun-types/index.d.ts` is a list of `/// <reference path="..." />` — and one of them,
   `bun.ns.d.ts`, is three lines that end in
   `declare global { export import Bun = BunModule; }`.

The obvious idea is to move `export type App = typeof routes` into a module of its own, so
that the app imports only a type. It cannot work, and it is worth saying why before someone
spends an afternoon on it: `typeof routes` is a query over a *value*, so resolving it
requires the module that declares `routes` — and that module imports Elysia. Measured:
importing the type from a separate module left the program with the same 28 `bun-types`
files and one extra server file. What the app imports is a small type, but computing it
means loading everything that type is made of.

The `types` array never had a say. It decides which `@types` packages are included *by
default*; it does not govern module resolution, and it cannot veto a reference directive.
Only keeping Elysia's declarations out of the program would, which means giving up Eden.

So the app's "no Bun globals" property is weaker than its tsconfig suggests — and it is worth
getting back, because the failure mode is silent: the code compiles, ships, and throws `Bun
is not defined` the first time something runs in a browser.

`app/tsconfig.guard.json` gets it back by narrowing rather than giving up. It is the ordinary
config minus one file: `lib/api/client.ts`, the only module allowed to import the server.
Everything else under `src/` is compiled in a program where `Bun` is undeclared again, so
`Bun.file()` in a component is a compile error — the same capability-level judgement the
tsconfig used to give for free, covering all of Bun's surface rather than a list of names.
The app's `check` script runs it as a second `svelte-check` pass.

Two things make it work, and a third makes it honest.

- The exclusion holds only while no covered file imports the excluded module. `assets.ts`
  needed a string from it once, which pulled it straight back in: measured, 28 `bun-types`
  files in the guard's program and a guard that passed while guarding nothing. So the string
  lives in `lib/api/prefix.ts`, which imports nothing, and `client.ts` does not re-export it.
- The barrier is judged by the compiler, so it covers `import { file } from "bun"` and Node's
  globals too — things a search for `Bun.` would miss.
- `guard/bun-canary.ts` is a tripwire for the guard itself: a `@ts-expect-error` on a line
  that reads `Bun`, which errors *when there is nothing left to error about*. Disarm the
  guard and that file reports an unused directive; measured both ways, with the ordinary
  config reporting zero errors while the guard reported one.

The tempting alternative — a test that greps `app/src/` for `Bun.` — was not taken. It judges
the shape of the text rather than what the compiler knows, so it misses the module form and
every Node global, and it needs a comment-stripper to avoid failing on prose that mentions
the very thing it forbids.

## Trap 4: `bun test` is not `bun run test`

At the time this section was written, the repo had four test lanes and two runners: `shared` ran
under Bun's own runner, and the app ran under Vitest, because its logic lane reads runes — which
exist only after the Svelte compiler has been through the file — and its browser lane needs a
browser.

> **2026-10-03** — this said "`shared` and `server`", and both are gone: the atlas has no server, and
> `shared` folded into the app's `src/domain` the same day. **No lane is on Bun's runner here any
> more** — the two `bunfig.toml` files are what is left of the trap, and they still matter, because
> bare `bun test` would read the app's tests as plain TypeScript.
>
> **2026-12-05** — `shared` and `server` return with the central-storage migration
> (`prompt-atlas/docs/central-storage.md`), but the two-runner arrangement is not coming back: both
> new lanes are planned on Vitest, and the `bunfig.toml` files still keep bare `bun test` from
> reading the app's tests as plain TypeScript.

`bun run test` runs the `test` script and so drives all four. Bare `bun test` invokes Bun's
runner directly and ignores the script entirely, which means it reads the app's test files
as plain TypeScript. What comes back is not subtle:

```
ReferenceError: $state is not defined
error: vitest/browser can be imported only inside the Browser Mode
```

Neither line says anything about the code, and nothing is wrong with the tests. Worse, run
from the root it also walks into `repos/` — vendored, read-only, never `bun install`ed —
and reports failures from a dependency's own suite, 1,554 tests of it.

What needs fixing is not the tests but the invitation: two commands one word apart, where
the shorter one silently runs the wrong tool. A `bunfig.toml` in each place closes it.

- **Root** — `pathIgnorePatterns` scopes discovery to what Bun's runner actually serves, so
  bare `bun test` reports exactly `shared` plus `server` and stays out of `repos/`.
- **App** — everything is ignored, so bare `bun test` answers "No tests found!" and exits
  non-zero. A loud mistake beats three failures that say nothing about the code, and
  silence would be worst of all: zero tests and exit 0 reads as a pass.

The shape of this is trap 2's shape. Two things nearly identical in name or in version,
where the tool never tells you which one you got.

## Trap 5: a refusal status typed as `number` costs the caller the whole response

Elysia infers a route's response from what the handler returns, and it can only do that when the
status is a literal it can narrow. A lookup in a map annotated `Record<SomeProblem, number>` is
typed `number`, the union collapses, and **Eden then types `.data` as the refusal arm** — so the
first field a caller reaches for does not exist, and every error after it is about that.

Measured while adding the app's project layer. `OPEN_REFUSALS[opened.code]` in the handler of
`POST /project/open` produced seven errors in the app, all of the shape "Property 'token' does not
exist on type '{ code: OpenProblem; message: string }'". The fix is the idiom the app already uses
for its label maps, and it keeps the literals:

```ts
const OPEN_REFUSALS = {
  NOT_A_PROJECT: 422,
  VERSION_TOO_NEW: 422,
  MALFORMED: 422,
  ROOT_MISSING: 410,
} as const satisfies Record<OpenProblem, number>;
```

`import/scan` never hit this, and the reason is worth knowing: its status comes from a ternary,
which is already `413 | 422` — a union of literals. The trap waited for the third route to need a
status table.

## What does not become an endpoint

Worth deciding on purpose, because the reflex is to add one:

- **Anything the browser can keep itself.** Recent projects are a `localStorage` record,
  not a server table: the record is small, and it is the browser's own memory.
- **Anything already derived.** Prompt tags, edge diffs and issue badges are computed
  from what was parsed, so they are not stored and not fetched.
- **A `health` route.** A failed call already says the backend is not there.
- **The bytes behind `<img>`.** A cover is a URL, not a call.

## Running the tools together

> **2026-10-03 — the tool this was written for no longer has a backend, so this section's premise has
> lost a tool.** Prompt Atlas reads its projects through the File System Access API
> (`prompt-atlas/docs/local-files.md`), `prompt-atlas/server` has been deleted, and there is no
> `bun run dev` on two terminals any more. The rest of this document still describes the shape a *new*
> tool with a backend should take, which is why it is kept rather than rewritten — but nothing here is
> a description of the atlas.
>
> One open question becomes a different one. **What `/` serves** was about mounting a second Elysia;
> with this tool static it is about static hosting: one built front end per segment, Vite's `base` per
> segment, and a fallback so `/atlas/anything` still answers that tool's `index.html`. The other items
> — where each built front end is found, and how the paths line up — survive unchanged, and the idle
> timeout below is now only a composer's question for tools that have servers to compose.

The shape above is per tool — one app, one server, one segment — and composing them is meant to
stay this cheap, because **every tool's backend is Elysia**. A root `server.ts` can import each
tool's prefix-free `routes`, mount them all, and serve `/api/atlas` and `/api/<next tool>` from one
process on one port. Nothing in a tool changes to be composed: its segment comes from its own
`NAMESPACE`, and its app's client already points at that segment, so the same build works standing
alone and standing beside its neighbours.

**The root is a production entry point, and only that** (decided 2026-10-03). There is no `dev` script
at the workspace root and there will not be one: development runs each tool on its own — two
terminals, `bun run dev` in the tool's `app/` and in its `server/`, with Vite's proxy carrying `/api`
to the other one. The root exists to serve *built* tools. A convenience script that becomes the thing
people actually run is how a dev server ends up in front of a real project, and the commands a person
uses are part of the design rather than a detail of it.

**Merging the backends is already paid for.** A tool's `routes` carry no prefix, and it exports
`server = new Elysia({ prefix: NAMESPACE }).use(routes)`; `App` is the type of the prefix-free former.
So a root server is `new Elysia().use(atlas.server).use(comic.server)` — one line, nothing changes in
any tool, and nothing changes at the client end either, whose base was always the absolute
`/api/atlas`. That is what the shape above was built for, and it is why `NAMESPACE` lives in the tool
rather than in the composer.

One thing the composer owns that no tool can: the **idle timeout**, which Elysia's Bun adapter takes
per process. Each tool exports its own number with the measurement behind it (`IDLE_TIMEOUT`); a
composer takes the largest, or the longest route in the toolbox gets cut off at whichever tool's
number happened to win.

**What is genuinely open is what is served at `/`,** and the second tool is what makes it real — a
comic editor, whose projects save much as these do. Its arrival is also what makes the decision
unavoidable rather than merely available: a second tool needs somewhere to be mounted and a URL to be
reached at.

- **Where each tool's built front end is found.** One output folder per tool, or a single build that
  emits into one place. Either way something has to be told, and today nothing is served at all:
  development goes through Vite's dev server, and a built app is served by nothing.
- **How the paths line up.** A tool served at `/atlas/` needs its own assets requested from `/atlas/…`,
  which is Vite's `base` — while its client base stays the absolute `/api/atlas` it already is, so the
  two move independently. Serving is then a static route per segment plus a fallback, so
  `/atlas/anything` still answers with that tool's `index.html`.
- **What the root URL is** once several tools share a port. A landing page, or one tool at `/`.
- **Whether the second tool's persistence is shared with the first, or written again.** "Much like this
  one" is exactly the condition under which a package is worth extracting — and also the condition
  under which it is not, if the second implementation turns out to differ where it matters. That
  question is answered by writing the second one, not by generalising the first.

**Testing never composes.** Each tool keeps a way to start on its own, and no test lane boots a
neighbour: a tool's tests that needed the others running would be tests of the toolbox, which is a
different thing from a test of the tool — and a slower, flakier one.

**A tool declares its own idle timeout.** Elysia's Bun adapter passes `idleTimeout: 30`, and the
number is the adapter's default rather than a decision: `{ idleTimeout: 30, ...app.config.serve,
...options }`, so a tool's own `listen` can override it. That matters for a tool whose routes do
unbounded work — reading every asset a project names, copying a folder's worth of files, walking a
directory — because the measurement is unforgiving. With a throwaway probe that slept 45 seconds in
a handler: the connection was **closed at 32.7 s**, and the caller saw a **503**, which is the same
thing a *refused* connection produces. "The backend is not running" is therefore a lie in one of the
two cases, and nothing on the wire distinguishes them.

The knob belongs to whoever runs the server; the knowledge belongs to the tool. So the tool exports
it — `IDLE_TIMEOUT` in `prompt-atlas/server/src/app.ts`, 120 seconds, derived from the worst case the
design allows (a 5000-file scan at the 10.6 ms/image it measured, about 53 s) rather than guessed —
and passes it to its own `listen`. A root server composing several tools reads each one's and takes
the largest. Measured after the fix: the same 45-second handler answers, in 46.2 s.

## Checklist for a new tool

1. Three packages under the workspace: `shared`, `server`, `app`. `shared` gets the types
   both sides speak and nothing Bun- or DOM-specific.
2. `server`: Elysia, method-chained, with routes that carry **no prefix**, plus a separate
   instance that mounts them where the tool lives —
   `new Elysia({ prefix: NAMESPACE }).use(routes)`. Export the *prefix-free* one as the
   app's `App` type, and point `module`/`types`/`exports` at that file.
3. `app`: `bun add @elysiajs/eden` and `bun add -d prompt-atlas-server` for its types. Do
   not add `elysia`: it is a peer of Eden's and lands in the app's context either way, so
   declaring it only misleads about the dependency. Then make the types-only rule real —
   resolve `prompt-atlas-server` to a path that does not exist in `vite.config.ts`, and end
   the app's `check` with `vite build`.
4. If the app ends up on a different TypeScript than the server, add the `paths` alias for
   `elysia` in the app's tsconfig, with the reason in a comment. Check first
   (`ls -d node_modules/.bun/elysia@*`) — with one TypeScript across the workspace there is
   nothing to alias, and the alias is a workaround for a version-bound accident rather
   than a design.
5. Add a guard config: the ordinary one minus the single module allowed to import the
   server, run as a second `svelte-check` pass in the app's `check`. Keep anything the rest
   of the app needs from that module — a URL prefix is the usual one — in a file that imports
   nothing, because one import of the excluded module disarms the guard in silence. Add the
   `@ts-expect-error` canary under `guard/` so that disarming fails a check instead.
6. Proxy `/api` to the API port in `vite.config.ts`, using the same `PORT` the server reads.
7. One client module that spells the segment once and passes it to `treaty<App>`, and use
   that same constant anywhere else a URL is built — a cover, a test. Two spellings is how
   they drift.
8. Tests: the server's lane may use `app.handle`; the client needs one test that goes
   through the client and asserts a positive fact from the body. Keep the two commands
   distinct — `bun test` is Bun's runner, `bun run test` runs the script — and scope the
   former with a `bunfig.toml` so it cannot read files the latter owns.
9. Write down anything that surprised you, here or in `agent-patterns/`, while it is still
   surprising.
