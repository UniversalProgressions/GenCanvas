import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    type AtlasProjectRecord,
} from "prompt-atlas-shared";
import { server as app } from "../src/app";
import { closeSession, openSession } from "../src/sessions";

/**
 * Writing a project file.
 *
 * Three things are on trial here and each has its own failure mode: that the token rather than
 * the record decides where the file lands, that a tab cannot overwrite work it never read, and
 * that deletion stays inside `assets/`. The deletions are the reason the order of the work inside
 * a save matters, so several of these assert what a refusal did *not* do.
 */
const FIXTURES = join(import.meta.dir, "../../shared/test-fixtures");
const BATCH = join(FIXTURES, "batches/comfyui-batch4");
const FILE = "proj.atlas.json";

const HASH = "71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73";
const COLLECTED = `assets/render-0001-${HASH.slice(0, 8)}.png`;

const roots: string[] = [];
const tokens: string[] = [];

async function project(): Promise<{ root: string; token: string }> {
    const root = await mkdtemp(join(tmpdir(), "atlas-save-"));
    roots.push(root);
    const session = openSession(root, join(root, FILE));
    tokens.push(session.token);
    return { root, token: session.token };
}

/** A record with one collected asset and one node: enough to have a shape, small enough to read. */
function record(
    overrides: Partial<AtlasProjectRecord> = {},
): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        // Deliberately wrong: the token is what decides, and a test should be able to see it.
        root: "/somewhere/else/entirely",
        name: "proj",
        savedAt: "2026-01-01T00:00:00.000Z",
        assets: [
            {
                hash: HASH,
                name: "render-0001.png",
                size: 10,
                path: COLLECTED,
                mtime: 1,
            },
        ],
        nodes: [{ id: "n_1", x: 0, y: 0, images: [HASH] }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

interface SaveAnswer {
    record: AtlasProjectRecord;
    collected: { hash: string; from: string; path: string }[];
    removed: string[];
}

function save(
    token: string,
    body: Record<string, unknown>,
): Promise<Response> {
    return app.handle(
        new Request("http://localhost/api/atlas/project/save", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ token, ...body }),
        }),
    );
}

async function answer(token: string, body: Record<string, unknown>) {
    return (await (await save(token, body)).json()) as SaveAnswer;
}

async function onDisk(root: string): Promise<AtlasProjectRecord> {
    return JSON.parse(await readFile(join(root, FILE), "utf8")) as AtlasProjectRecord;
}

/** A real render in the repo: an absolute path outside any project folder, as a linked asset. */
async function linked(): Promise<{ hash: string; name: string; size: number; path: string }> {
    const name = (await readdir(BATCH)).find((file) => file.endsWith(".png"));
    if (!name) throw new Error(`no fixture in ${BATCH}`);
    const path = join(BATCH, name);
    const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
    return {
        hash: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        name,
        size: bytes.byteLength,
        path,
    };
}

afterEach(async () => {
    while (tokens.length > 0) closeSession(tokens.pop() as string);
    while (roots.length > 0) {
        await rm(roots.pop() as string, { recursive: true, force: true });
    }
});

describe("POST /project/save", () => {
    test("writes the file the token names, with the root the server knows", async () => {
        const { root, token } = await project();

        const response = await save(token, { record: record() });
        expect(response.status).toBe(200);

        const written = (await response.json()) as SaveAnswer;
        expect(written.record.root).toBe(root);
        expect(written.record.savedAt).not.toBe(record().savedAt);
        expect(Date.parse(written.record.savedAt)).toBeGreaterThan(Date.now() - 60_000);
        expect(await onDisk(root)).toEqual(written.record);

        // Readable on purpose: two-space indent, and a newline so it diffs cleanly.
        const text = await readFile(join(root, FILE), "utf8");
        expect(text).toContain('\n  "format": "prompt-atlas"');
        expect(text.endsWith("}\n")).toBe(true);
    });

    test("leaves no part file behind", async () => {
        const { root, token } = await project();

        await save(token, { record: record() });

        expect(await readdir(root)).toEqual([FILE]);
    });

    test("refuses a record that is not one of ours, and writes nothing", async () => {
        const { root, token } = await project();

        const response = await save(token, { record: { hello: "world" } });

        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ code: "NOT_A_PROJECT" });
        expect(await readdir(root)).toEqual([]);
    });

    test("a tab that never read the file cannot write over it", async () => {
        const { root, token } = await project();
        await save(token, { record: record() });
        const before = await readFile(join(root, FILE), "utf8");

        const response = await save(token, { record: record({ name: "renamed" }) });

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            code: "PROJECT_CHANGED_ON_DISK",
        });
        expect(await readFile(join(root, FILE), "utf8")).toBe(before);
    });

    test("a tab that read the file can save over it", async () => {
        const { root, token } = await project();
        const first = await answer(token, { record: record() });

        const response = await save(token, {
            record: record({ name: "renamed" }),
            savedAt: first.record.savedAt,
        });

        expect(response.status).toBe(200);
        expect((await onDisk(root)).name).toBe("renamed");
    });

    test("and a tab that never read it can, when it says so", async () => {
        const { root, token } = await project();
        await save(token, { record: record() });

        // The same request the test above refuses, with one flag. The user was told the file had
        // changed and chose this tab's version, and there is nothing else in the request that
        // could have been read as that.
        const response = await save(token, {
            record: record({ name: "renamed" }),
            force: true,
        });

        expect(response.status).toBe(200);
        expect((await onDisk(root)).name).toBe("renamed");
    });

    test("refuses a removal list that leaves assets/, before writing anything", async () => {
        const { root, token } = await project();
        await writeFile(join(root, "outside.txt"), "do not delete me");

        // `assets-old` is the case the trailing separator exists for: it starts with the same
        // characters without being the folder.
        for (const path of ["../outside.txt", "assets-old/x.png", "outside.txt"]) {
            const response = await save(token, {
                record: record(),
                removeAssets: [path],
            });

            expect(response.status).toBe(403);
            expect(await response.json()).toMatchObject({
                code: "PATH_OUTSIDE_ROOT",
            });
        }

        expect(await readdir(root)).toEqual(["outside.txt"]);
    });

    test("deletes what was there, and reports only that", async () => {
        const { root, token } = await project();
        await mkdir(join(root, "assets"), { recursive: true });
        await writeFile(join(root, "assets/orphan.png"), "orphan");

        const body = await answer(token, {
            record: record({ assets: [] }),
            removeAssets: ["assets/orphan.png", "assets/never-there.png"],
        });

        expect(body.removed).toEqual(["assets/orphan.png"]);
        expect(await readdir(join(root, "assets"))).toEqual([]);
    });

    test("never deletes a file the record still references", async () => {
        const { root, token } = await project();
        await mkdir(join(root, "assets"), { recursive: true });
        await writeFile(join(root, COLLECTED), "still referenced");

        // The list comes from the app's diff of *unreferenced* files, so a path in both lists
        // means the app and the record disagree — and deleting a live asset is the one mistake
        // here that cannot be undone.
        const body = await answer(token, {
            record: record(),
            removeAssets: [COLLECTED],
        });

        expect(body.removed).toEqual([]);
        expect(await readdir(join(root, "assets"))).toEqual([
            COLLECTED.slice("assets/".length),
        ]);
    });

    test("collects a linked file into the folder, and rewrites the record to say so", async () => {
        const { root, token } = await project();
        const render = await linked();
        const stored = `assets/${render.name.slice(0, -4)}-${render.hash.slice(0, 8)}.png`;

        const body = await answer(token, {
            record: record({
                assets: [
                    {
                        hash: render.hash,
                        name: render.name,
                        size: render.size,
                        path: render.path,
                    },
                ],
            }),
            collect: true,
        });

        expect(body.collected).toEqual([
            { hash: render.hash, from: render.path, path: stored },
        ]);
        // Both in the answer and in the file that will be read next time.
        expect(body.record.assets[0]?.path).toBe(stored);
        expect((await onDisk(root)).assets[0]?.path).toBe(stored);

        // A copy, not a reference: the bytes are the asset the record names.
        const copied = new Uint8Array(
            await Bun.file(join(root, stored)).arrayBuffer(),
        );
        expect(
            new Bun.CryptoHasher("sha256").update(copied).digest("hex"),
        ).toBe(render.hash);
    });

    test("leaves a linked file that has gone linked, rather than failing the save", async () => {
        const { root, token } = await project();
        const missing = join(root, "not-here.png");

        const body = await answer(token, {
            record: record({
                assets: [{ hash: HASH, name: "gone.png", size: 1, path: missing }],
            }),
            collect: true,
        });

        expect(body.collected).toEqual([]);
        expect(body.record.assets[0]?.path).toBe(missing);
        expect((await onDisk(root)).assets[0]?.path).toBe(missing);
    });

    test("refuses a token it never issued, and writes nothing", async () => {
        const { root } = await project();

        const response = await save("00000000-0000-4000-8000-000000000000", {
            record: record(),
        });

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ code: "PROJECT_NOT_OPEN" });
        expect(await readdir(root)).toEqual([]);
    });
});
