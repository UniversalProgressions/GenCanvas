import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeAsset } from "../src/asset";

/**
 * Writing an uploaded image into a project folder.
 *
 * What is on trial is not that bytes land on disk — it is that the identity the browser
 * computed survives the trip. So the cases worth having are a hash that does not match, a
 * name that tries to leave the folder, and the same asset arriving twice.
 */
const FIXTURES = join(import.meta.dir, "../../shared/test-fixtures");
const BATCH = join(FIXTURES, "batches/comfyui-batch4");

const temporary: string[] = [];

async function project(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "atlas-project-"));
    temporary.push(root);
    return root;
}

/** A real render, with the hash Bun's own hasher gives its bytes. */
async function render(): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    hash: string;
    name: string;
}> {
    const name = (await readdir(BATCH)).find((file) => file.endsWith(".png"));
    if (!name) throw new Error(`no fixture in ${BATCH}`);

    const bytes = new Uint8Array(
        await Bun.file(join(BATCH, name)).arrayBuffer(),
    );
    return {
        bytes,
        hash: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        name,
    };
}

afterEach(async () => {
    while (temporary.length > 0) {
        const root = temporary.pop() as string;
        await rm(root, { recursive: true, force: true });
    }
});

describe("writeAsset", () => {
    test("writes the bytes under a name carrying the hash, and says where", async () => {
        const root = await project();
        const { bytes, hash, name } = await render();

        const result = await writeAsset(root, bytes, name, hash);

        expect(result.ok).toBe(true);
        if (!result.ok) return;

        // `render-0001.png` and `71c480df…` → `assets/render-0001-71c480df.png`.
        expect(result.path).toBe(
            `assets/${name.slice(0, -4)}-${hash.slice(0, 8)}.png`,
        );
        expect(result.size).toBe(bytes.byteLength);
        expect(result.mtime).toBeGreaterThan(Date.now() - 60_000);

        // And the file really holds those bytes: the trip is the thing being tested.
        const written = new Uint8Array(
            await Bun.file(join(root, result.path)).arrayBuffer(),
        );
        expect(
            new Bun.CryptoHasher("sha256").update(written).digest("hex"),
        ).toBe(hash);
        expect((await stat(join(root, result.path))).size).toBe(
            bytes.byteLength,
        );
    });

    test("refuses bytes that are not the asset they claim to be", async () => {
        const root = await project();
        const { bytes, name } = await render();

        const result = await writeAsset(root, bytes, name, "0".repeat(64));

        expect(result).toEqual({ ok: false, code: "HASH_MISMATCH" });
        // A refusal that leaves a file behind is not a refusal, so nothing was created
        // either — not even the folder.
        await expect(readdir(join(root, "assets"))).rejects.toThrow();
    });

    test("cannot be talked out of the folder by its name", async () => {
        const root = await project();
        const outside = join(root, "..");
        const { bytes, hash } = await render();
        const escapee = `escape-probe-${Date.now()}.png`;

        const result = await writeAsset(
            root,
            bytes,
            `../../${escapee}`,
            hash,
        );

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.path.startsWith("assets/")).toBe(true);
        expect(result.path).not.toContain("..");
        expect(await Bun.file(join(outside, escapee)).exists()).toBe(false);
    });

    test("does not write an asset it has already written", async () => {
        const root = await project();
        const { bytes, hash, name } = await render();

        const first = await writeAsset(root, bytes, name, hash);
        if (!first.ok) throw new Error("the first write should have succeeded");

        // Leave a mark: if the second call wrote again, the mark would be gone.
        const target = join(root, first.path);
        await writeFile(target, "junk");

        const second = await writeAsset(root, bytes, name, hash);
        if (!second.ok) throw new Error("the second write should have succeeded");

        expect(second.path).toBe(first.path);
        expect(await Bun.file(target).text()).toBe("junk");
    });

    test("refuses something that is not an image", async () => {
        const root = await project();
        const { bytes, hash } = await render();

        expect(await writeAsset(root, bytes, "notes.txt", hash)).toEqual({
            ok: false,
            code: "NOT_AN_IMAGE",
        });
    });
});
