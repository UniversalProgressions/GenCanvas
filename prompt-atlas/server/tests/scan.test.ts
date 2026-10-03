import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server as app } from "../src/app";
import { scanDirectory } from "../src/scan";
import { parseImageMetadata } from "prompt-atlas-shared";

/**
 * What a scan of a directory turns into.
 *
 * The claim worth testing here is not that the walk works — it is that the hash the
 * server computes is the hash the browser computes for the same file. The two runtimes
 * share one implementation, so a fixture that hashes to the value Bun's own hasher
 * produces is the same fixture the app would recognise.
 */
const FIXTURES = join(import.meta.dir, "../../shared/test-fixtures");
const BATCH = join(FIXTURES, "batches/comfyui-batch4");

const temporary: string[] = [];

async function makeDirectory(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "atlas-scan-"));
    temporary.push(dir);
    return dir;
}

async function post(body: unknown): Promise<{ status: number; body: any }> {
    const response = await app.handle(
        new Request("http://localhost/api/atlas/import/scan", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
        }),
    );
    return { status: response.status, body: await response.json() };
}

afterEach(async () => {
    while (temporary.length > 0) {
        const dir = temporary.pop() as string;
        await rm(dir, { recursive: true, force: true });
    }
});

describe("POST /api/atlas/import/scan", () => {
    test("reads a real batch, with the hash the browser would compute", async () => {
        const { status, body } = await post({ dir: BATCH });

        expect(status).toBe(200);
        expect(body.files).toHaveLength(4);
        expect(body.skipped).toEqual([]);

        for (const file of body.files) {
            expect(file.path.startsWith("/")).toBe(true);
            expect(file.name).toMatch(/\.png$/);
            expect(file.status).toBe("parsed");
            expect(file.params).toBeDefined();

            // The whole point: the same bytes, the same SHA-256, whichever side reads
            // them. Compared against Bun's own hasher rather than against our helper,
            // so this cannot pass by both sides being wrong together.
            const bytes = await Bun.file(file.path).arrayBuffer();
            expect(file.hash).toBe(
                new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
            );
            expect(file.size).toBe(bytes.byteLength);
        }
    });

    test("is sorted, so the same directory always reads the same way", async () => {
        const { body } = await post({ dir: BATCH });
        const paths = body.files.map((file: { path: string }) => file.path);
        expect(paths).toEqual([...paths].sort());
    });

    test("carries everything a node needs, and nothing only the inspector reads", async () => {
        const { body } = await post({ dir: BATCH });
        const [file] = body.files;

        // Grouping reads `params`, `status` and `software`; a badge quotes `detail`. A
        // scanned image has to answer for all of it, because the browser never held
        // these bytes and has no parse of its own to fall back on.
        expect(typeof file.software).toBe("string");
        expect(file.container).toBe("png");
        expect(file.detail).toBeUndefined(); // a healthy file has nothing to say

        // The two heavy members are deliberately absent: that is what keeps a scan of a
        // thousand files a small response, and the inspector fetches them itself.
        expect(file.raw).toBeUndefined();
        expect(file.comfyNodes).toBeUndefined();
    });

    test("a file it could not read still says why", async () => {
        const dir = await makeDirectory();
        const path = join(dir, "broken.png");
        await writeFile(path, "not really a png");

        const { body } = await post({ dir });
        const [file] = body.files;

        const metadata = await parseImageMetadata(
            new Uint8Array(await Bun.file(path).arrayBuffer()),
        );
        expect(metadata.status).not.toBe("parsed");
        // The precondition, so the comparison below cannot pass on two undefineds.
        expect(typeof metadata.detail).toBe("string");
        expect(file.status).toBe(metadata.status);
        expect(file.detail).toBe(metadata.detail);
    });

    test("reports a file that is not an image rather than hiding it", async () => {
        const dir = await makeDirectory();
        await writeFile(join(dir, "render.png"), "not really a png");
        await writeFile(join(dir, "notes.txt"), "ignore me");

        const { body } = await post({ dir });

        // A `.txt` is not something we would ever read; a file that claims to be a PNG
        // is reported with whatever the parser made of it.
        expect(body.files).toHaveLength(1);
        expect(body.files[0]?.name).toBe("render.png");
        expect(body.files[0]?.status).not.toBe("parsed");
    });

    test("walks subdirectories, and skips hidden ones", async () => {
        const dir = await makeDirectory();
        await mkdir(join(dir, "nested/deeper"), { recursive: true });
        await mkdir(join(dir, ".cache"), { recursive: true });
        await writeFile(join(dir, "top.png"), "x");
        await writeFile(join(dir, "nested/one.png"), "x");
        await writeFile(join(dir, "nested/deeper/two.png"), "x");
        await writeFile(join(dir, ".cache/ignored.png"), "x");

        const recursive = await post({ dir });
        // Sorted by full path, not by name: `nested/deeper/two.png` comes before
        // `nested/one.png`, because `d` does.
        expect(
            recursive.body.files.map((file: { name: string }) => file.name),
        ).toEqual(["two.png", "one.png", "top.png"]);

        const shallow = await post({ dir, recursive: false });
        expect(
            shallow.body.files.map((file: { name: string }) => file.name),
        ).toEqual(["top.png"]);
    });

    test("refuses a directory it cannot read, with a code the app can act on", async () => {
        const { status, body } = await post({ dir: "/definitely/not/here" });

        expect(status).toBe(422);
        expect(body.code).toBe("DIR_UNREADABLE");
        expect(body.message).toContain("/definitely/not/here");
    });

    test("gives up on a directory that holds too many images", async () => {
        const dir = await makeDirectory();
        for (const name of ["a.png", "b.png", "c.png", "d.png"]) {
            await writeFile(join(dir, name), "x");
        }

        // The real limit would need thousands of files; the walker takes one so the
        // guard can be tested at all.
        await expect(scanDirectory(dir, { limit: 3 })).rejects.toThrow(
            /more than 3 images/,
        );
    });
});
