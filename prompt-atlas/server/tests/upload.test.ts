import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server as app } from "../src/app";
import type { UploadResult } from "../src/asset";
import { closeSession, openSession } from "../src/sessions";

/**
 * Uploading bytes into an open project.
 *
 * The route is the first one that writes to disk, so what is on trial here is the two things
 * that make it safe to have: that it writes only into the project its token names, and that a
 * body which is not JSON never reaches a handler at all.
 */
const FIXTURES = join(import.meta.dir, "../../shared/test-fixtures");
const BATCH = join(FIXTURES, "batches/comfyui-batch4");

const roots: string[] = [];
const tokens: string[] = [];

async function project(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "atlas-upload-"));
    roots.push(root);
    const session = openSession(root, join(root, "proj.atlas.json"));
    tokens.push(session.token);
    return session.token;
}

/** A real render, and the hash of its bytes. */
async function render(): Promise<{
    bytes: Uint8Array;
    hash: string;
    name: string;
}> {
    const name = (await readdir(BATCH)).find((file) => file.endsWith(".png"));
    if (!name) throw new Error(`no fixture in ${BATCH}`);

    const bytes = new Uint8Array(await Bun.file(join(BATCH, name)).arrayBuffer());
    return {
        bytes,
        hash: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        name,
    };
}

async function upload(
    token: string,
    files: { name: string; hash: string; bytes: Uint8Array }[],
): Promise<Response> {
    return app.handle(
        new Request("http://localhost/api/atlas/assets", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                token,
                files: files.map((file) => ({
                    ...file,
                    bytes: Buffer.from(file.bytes).toString("base64"),
                })),
            }),
        }),
    );
}

/** What the route answers with, in the order it answers. */
async function results(response: Response): Promise<UploadResult[]> {
    const body = (await response.json()) as { files: UploadResult[] };
    return body.files;
}

/** How many files a project has collected. Zero when the folder was never made. */
async function collected(root: string): Promise<string[]> {
    return readdir(join(root, "assets")).catch(() => []);
}

afterEach(async () => {
    while (tokens.length > 0) closeSession(tokens.pop() as string);
    while (roots.length > 0) {
        await rm(roots.pop() as string, { recursive: true, force: true });
    }
});

describe("POST /assets", () => {
    test("writes the bytes into the project, and says where they went", async () => {
        const token = await project();
        const render_ = await render();

        const response = await upload(token, [render_]);
        expect(response.status).toBe(200);

        const files = await results(response);
        expect(files).toEqual([
            {
                ok: true,
                hash: render_.hash,
                path: `assets/${render_.name.slice(0, -4)}-${render_.hash.slice(0, 8)}.png`,
                size: render_.bytes.byteLength,
                mtime: expect.any(Number),
            },
        ]);

        const written = files[0];
        if (!written?.ok) throw new Error("expected a write");
        const root = roots[0] as string;
        const onDisk = new Bun.CryptoHasher("sha256")
            .update(new Uint8Array(await Bun.file(join(root, written.path)).arrayBuffer()))
            .digest("hex");
        expect(onDisk).toBe(render_.hash);
    });

    test("the bytes are servable as soon as they are written", async () => {
        const token = await project();
        const render_ = await render();

        await upload(token, [render_]);

        // Nothing has reopened the project yet, so this only works if writing registered the
        // bytes: the inspector's heavy sections fetch exactly this URL.
        const cover = await app.handle(
            new Request(`http://localhost/api/atlas/asset/${render_.hash}`),
        );
        expect(cover.status).toBe(200);
        const served = new Uint8Array(await cover.arrayBuffer());
        expect(new Bun.CryptoHasher("sha256").update(served).digest("hex")).toBe(
            render_.hash,
        );
    });

    test("one asset it will not take does not take the batch with it", async () => {
        const token = await project();
        const render_ = await render();
        const root = roots[0] as string;
        const lie = "0".repeat(64);

        const files = await results(
            await upload(token, [
                { ...render_, hash: lie },
                render_,
            ]),
        );

        // Refused, and named: the caller sent two things and can tell which one is which.
        expect(files).toContainEqual({ ok: false, hash: lie, code: "HASH_MISMATCH" });
        const written = files.filter((file) => file.hash === render_.hash);
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({ ok: true });
        // A refusal that left a file behind would not be a refusal.
        expect(await collected(root)).toEqual([
            `${render_.name.slice(0, -4)}-${render_.hash.slice(0, 8)}.png`,
        ]);
    });

    test("the same asset twice in one batch is one file", async () => {
        const token = await project();
        const render_ = await render();
        const root = roots[0] as string;

        const files = await results(await upload(token, [render_, render_]));

        expect(files.every((file) => file.ok)).toBe(true);
        expect((await collected(root)).length).toBe(1);
    });

    test("refuses a token it never issued, and could not write anything", async () => {
        const root = await mkdtemp(join(tmpdir(), "atlas-upload-"));
        roots.push(root);
        const render_ = await render();

        const response = await upload("00000000-0000-4000-8000-000000000000", [
            render_,
        ]);

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            code: "PROJECT_NOT_OPEN",
        });
        // The folder is not even made: a request that names no project touches no disk.
        expect(await collected(root)).toEqual([]);
    });

    test("refuses a name that is not an image", async () => {
        const token = await project();
        const render_ = await render();
        const root = roots[0] as string;

        const files = await results(
            await upload(token, [{ ...render_, name: "notes.txt" }]),
        );

        expect(files).toEqual([
            { ok: false, hash: render_.hash, code: "NOT_AN_IMAGE" },
        ]);
        expect(await collected(root)).toEqual([]);
    });

    test("refuses an image bigger than it will take, before writing it", async () => {
        const token = await project();
        const root = roots[0] as string;
        const render_ = await render();
        // Base64 of zero bytes is all `A`s, so an oversized payload costs nothing to build.
        // 44 MB of them decode to 33 MB, just over the 32 MB the route accepts.
        const huge = "A".repeat(44 * 1024 * 1024);

        const response = await app.handle(
            new Request("http://localhost/api/atlas/assets", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    token,
                    files: [{ ...render_, bytes: huge }],
                }),
            }),
        );

        expect(await results(response)).toEqual([
            { ok: false, hash: render_.hash, code: "BODY_TOO_LARGE" },
        ]);
        expect(await collected(root)).toEqual([]);
    });

    test("a body that is not JSON never reaches a handler", async () => {
        const token = await project();
        const root = roots[0] as string;
        const render_ = await render();
        const body = JSON.stringify({
            token,
            files: [
                {
                    ...render_,
                    bytes: Buffer.from(render_.bytes).toString("base64"),
                },
            ],
        });

        // Both of these are CORS "simple requests": no preflight, so the server refusing them
        // is the only thing standing between a foreign page and a write. This is the property
        // that would be lost by accepting form data, and it is asserted here because this is
        // the first route that changes files on disk.
        for (const contentType of [
            "text/plain",
            "application/x-www-form-urlencoded",
        ]) {
            const response = await app.handle(
                new Request("http://localhost/api/atlas/assets", {
                    method: "POST",
                    headers: { "content-type": contentType },
                    body,
                }),
            );

            expect(response.status).toBe(422);
            expect(await collected(root)).toEqual([]);
        }
    });

    test("answers no preflight, so a browser never lets a foreign page try", async () => {
        // The other half of the same property. A cross-origin JSON write is not a CORS "simple
        // request", so a browser asks permission first — and permission is not something this
        // server has any reason to give. The preflight is the only chance to say no, because the
        // page that sends it cannot read the answer to anything that follows.
        const response = await app.handle(
            new Request("http://localhost/api/atlas/assets", {
                method: "OPTIONS",
                headers: {
                    origin: "https://example.invalid",
                    "access-control-request-method": "POST",
                    "access-control-request-headers": "content-type",
                },
            }),
        );

        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        expect(response.status).toBeGreaterThanOrEqual(400);
    });
});
