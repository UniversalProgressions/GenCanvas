import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    type AtlasProjectRecord,
} from "prompt-atlas-shared";
import { server as app } from "../src/app";
import { closeSession } from "../src/sessions";

/**
 * Opening a project.
 *
 * The three states an asset can come back in are the point of this file — unchanged, changed and
 * missing — and so is the promise that none of them stops an open. A project that refuses to open
 * because a picture was moved is worse than one that opens with a placeholder in it.
 *
 * The last shapes of path are here too, because they are where a project is *created*: a folder
 * with no project file in it, and a folder that does not exist yet.
 */
const FIXTURES = join(import.meta.dir, "../../shared/test-fixtures");
const BATCH = join(FIXTURES, "batches/comfyui-batch4");

const roots: string[] = [];
const tokens: string[] = [];

async function workspace(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "atlas-open-"));
    roots.push(root);
    return root;
}

/**
 * One of the renders, indexed so a test can take one of its own.
 *
 * That matters more than it looks: opening registers each file under its hash, and the registry
 * outlives a test. Two tests sharing a fixture would let the second one pass because of what the
 * first one registered.
 */
async function render(pick = 0): Promise<{ bytes: Uint8Array; hash: string; name: string }> {
    const names = (await readdir(BATCH)).filter((file) => file.endsWith(".png")).sort();
    const name = names[pick];
    if (!name) throw new Error(`no fixture ${pick} in ${BATCH}`);
    const bytes = new Uint8Array(await Bun.file(join(BATCH, name)).arrayBuffer());
    return {
        bytes,
        hash: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        name,
    };
}

function record(
    root: string,
    overrides: Partial<AtlasProjectRecord> = {},
): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root,
        name: "proj",
        savedAt: "2026-10-02T09:00:00.000Z",
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

/** A project folder with its file written by hand, the way a saved project looks on disk. */
async function saved(
    project: string,
    overrides: Partial<AtlasProjectRecord> = {},
    name = "proj",
): Promise<string> {
    await mkdir(project, { recursive: true });
    const file = join(project, `${name}${PROJECT_SUFFIX}`);
    await writeFile(file, `${JSON.stringify(record(project, overrides), null, 2)}\n`);
    return file;
}

interface OpenAnswer {
    token: string;
    record: AtlasProjectRecord;
    assets: {
        hash: string;
        state: string;
        detail?: string;
        digest?: { hash: string; container: string };
    }[];
    files: { path: string; size: number; mtime: number }[];
    alreadyOpen: boolean;
}

async function open(path: string): Promise<Response> {
    return app.handle(
        new Request("http://localhost/api/atlas/project/open", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ path }),
        }),
    );
}

async function opened(path: string): Promise<OpenAnswer> {
    const response = await open(path);
    if (response.status !== 200) {
        throw new Error(`${response.status}: ${await response.text()}`);
    }
    const answer = (await response.json()) as OpenAnswer;
    tokens.push(answer.token);
    return answer;
}

/** Put the render where the record says it is, under the name a collected asset gets. */
async function collect(project: string, name: string, hash: string): Promise<string> {
    const relative = `assets/${name.slice(0, -4)}-${hash.slice(0, 8)}.png`;
    const absolute = join(project, relative);
    await mkdir(join(project, "assets"), { recursive: true });
    await writeFile(absolute, await readFile(join(BATCH, name)));
    return relative;
}

afterEach(async () => {
    while (tokens.length > 0) closeSession(tokens.pop() as string);
    while (roots.length > 0) {
        await rm(roots.pop() as string, { recursive: true, force: true });
    }
});

describe("POST /project/open", () => {
    test("reads a project file back and hands out a token for it", async () => {
        const root = await workspace();
        const render_ = await render();
        const path = await collect(root, render_.name, render_.hash);
        const file = await saved(root, {
            assets: [
                {
                    hash: render_.hash,
                    name: render_.name,
                    size: render_.bytes.byteLength,
                    path,
                },
            ],
            nodes: [{ id: "n_1", x: 10, y: 20, images: [render_.hash] }],
        });

        const answer = await opened(file);

        expect(answer.token).toEqual(expect.any(String));
        expect(answer.alreadyOpen).toBe(false);
        expect(answer.record.root).toBe(root);
        expect(answer.record.nodes).toEqual([{ id: "n_1", x: 10, y: 20, images: [render_.hash] }]);

        // Unchanged, and described well enough to draw a node without a second request.
        expect(answer.assets).toHaveLength(1);
        expect(answer.assets[0]).toMatchObject({
            hash: render_.hash,
            state: "unchanged",
            digest: { hash: render_.hash, container: "png" },
        });
    });

    test("reports an asset whose bytes are not the ones the project recorded", async () => {
        const root = await workspace();
        // A render of its own: opening the same file in two tests would register one hash once and
        // make the servability check below pass for the wrong reason.
        const render_ = await render(1);
        const path = await collect(root, render_.name, render_.hash);
        const recorded = "0".repeat(64);
        const file = await saved(root, {
            assets: [{ hash: recorded, name: render_.name, size: 1, path }],
        });

        const answer = await opened(file);

        expect(answer.assets[0]).toMatchObject({
            hash: recorded,
            state: "changed",
            digest: { hash: render_.hash },
        });

        // The file's own hash is what can be served, because that is where the bytes are. The
        // recorded hash has nothing behind it any more.
        const served = await app.handle(
            new Request(`http://localhost/api/atlas/asset/${render_.hash}`),
        );
        expect(served.status).toBe(200);
        const gone = await app.handle(
            new Request(`http://localhost/api/atlas/asset/${recorded}`),
        );
        expect(gone.status).toBe(404);
    });

    test("a missing file does not stop the project from opening", async () => {
        const root = await workspace();
        const file = await saved(root, {
            assets: [
                {
                    hash: "a".repeat(64),
                    name: "gone.png",
                    size: 1,
                    path: "assets/gone-aaaaaaaa.png",
                },
            ],
            nodes: [{ id: "n_1", x: 0, y: 0, images: ["a".repeat(64)] }],
        });

        const answer = await opened(file);

        expect(answer.assets[0]).toMatchObject({
            hash: "a".repeat(64),
            state: "missing",
        });
        expect(answer.assets[0]?.digest).toBeUndefined();
        // The node is still there: the canvas places it with a placeholder cover.
        expect(answer.record.nodes).toHaveLength(1);
    });

    test("an asset with no path is missing, not an error", async () => {
        const root = await workspace();
        const file = await saved(root, {
            assets: [{ hash: "b".repeat(64), name: "dropped.png", size: 1 }],
        });

        const answer = await opened(file);

        // No path means no home on disk — an asset that was dropped and never uploaded, which is
        // the same thing to do something about as a file that has gone.
        expect(answer.assets[0]).toMatchObject({ state: "missing" });
        expect(answer.assets[0]?.detail).toMatch(/no path/);
    });

    test("refuses a project whose folder is gone, and says so", async () => {
        const root = await workspace();
        const file = await saved(join(root, "forwarded-from-elsewhere"), {
            root: join(root, "no-longer-here"),
        });

        const response = await open(file);

        expect(response.status).toBe(410);
        const body = (await response.json()) as { code: string; message: string };
        expect(body.code).toBe("ROOT_MISSING");
        expect(body.message).toContain(join(root, "no-longer-here"));
    });

    test("a folder opens the project file inside it", async () => {
        const root = await workspace();
        await saved(root, {}, "proj");

        const answer = await opened(root);

        expect(answer.record.name).toBe("proj");
        expect(answer.record.root).toBe(root);
    });

    test("a folder with no project file in it is a new project", async () => {
        const root = await workspace();
        const project = join(root, "brand-new");

        const answer = await opened(project);

        expect(answer.record.root).toBe(project);
        expect(answer.record.name).toBe("brand-new");
        expect(answer.record.assets).toEqual([]);
        expect(answer.record.nodes).toEqual([]);
        // Empty because nothing has ever been written; the first save needs no baseline for the
        // same reason.
        expect(answer.record.savedAt).toBe("");
        expect(answer.files).toEqual([]);
        // Opening creates nothing: the folder is made by the first save, so a path typed by
        // mistake costs a warning rather than a stray directory.
        expect(await readdir(project).catch(() => "missing")).toBe("missing");
    });

    test("a path that does not exist yet is a new project too", async () => {
        const root = await workspace();
        const project = join(root, "typed-by-hand");

        const answer = await opened(project);

        expect(answer.record.root).toBe(project);
        expect(answer.record.savedAt).toBe("");
    });

    test("a relative path is a name, resolved under the projects root", async () => {
        const root = await workspace();
        const previous = Bun.env.ATLAS_PROJECTS_ROOT;
        Bun.env.ATLAS_PROJECTS_ROOT = root;

        try {
            // §1's "save asks for a name": something has to turn the name into a path, and the app
            // is not able to — it has no idea what the server's home directory is.
            const answer = await opened("myproj");

            expect(answer.record.root).toBe(join(root, "myproj"));
            expect(answer.record.name).toBe("myproj");
            expect(answer.record.savedAt).toBe("");
        } finally {
            // `Bun.env.X = undefined` would store the string "undefined", which is why this is a
            // delete rather than an assignment in the common case.
            if (previous === undefined) delete Bun.env.ATLAS_PROJECTS_ROOT;
            else Bun.env.ATLAS_PROJECTS_ROOT = previous;
        }
    });

    test("warns when another tab has the project open, and opens it anyway", async () => {
        const root = await workspace();
        const file = await saved(root);

        const first = await opened(file);
        const second = await opened(file);

        expect(first.alreadyOpen).toBe(false);
        expect(second.alreadyOpen).toBe(true);
        // A warning, not a lock: two tabs on one project is something people do.
        expect(second.token).not.toBe(first.token);
    });

    test("lists what is in assets/, without reading any of it", async () => {
        const root = await workspace();
        const render_ = await render();
        const path = await collect(root, render_.name, render_.hash);
        await mkdir(join(root, "assets/nested"), { recursive: true });
        const file = await saved(root, {
            assets: [{ hash: render_.hash, name: render_.name, size: 1, path }],
        });

        const answer = await opened(file);

        expect(answer.files).toEqual([
            {
                path,
                size: render_.bytes.byteLength,
                mtime: expect.any(Number),
            },
        ]);
    });

    test("refuses a file that is not one of ours", async () => {
        const root = await workspace();
        const file = join(root, `other${PROJECT_SUFFIX}`);
        await writeFile(file, JSON.stringify({ hello: "world" }));

        const response = await open(file);

        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ code: "NOT_A_PROJECT" });
    });
});
