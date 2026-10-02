import { afterEach, describe, expect, test } from "bun:test";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server as app } from "../src/app";

/**
 * The endpoint that lets a cover render when the bytes are not in the browser.
 *
 * It is the only route the app never calls through its typed client — a plain
 * `<img src>` does — so what is worth testing is that the URL is a faithful promise: the
 * bytes that come back are the bytes the hash names.
 */
const FIXTURES = join(import.meta.dir, "../../shared/test-fixtures");
const BATCH = join(FIXTURES, "batches/comfyui-batch4");

const temporary: string[] = [];

async function makeDirectory(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "atlas-asset-"));
    temporary.push(dir);
    return dir;
}

async function scan(dir: string): Promise<any> {
    const response = await app.handle(
        new Request("http://localhost/api/atlas/import/scan", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ dir }),
        }),
    );
    return await response.json();
}

function get(hash: string): Promise<Response> {
    return app.handle(new Request(`http://localhost/api/atlas/asset/${hash}`));
}

afterEach(async () => {
    while (temporary.length > 0) {
        const dir = temporary.pop() as string;
        await rm(dir, { recursive: true, force: true });
    }
});

describe("GET /api/atlas/asset/:hash", () => {
    test("serves the bytes a scan just read, under the hash that names them", async () => {
        const { files } = await scan(BATCH);
        const first = files[0];

        const response = await get(first.hash);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("image/png");
        // Immutable is honest: the URL contains the content address.
        expect(response.headers.get("cache-control")).toContain("immutable");

        const bytes = new Uint8Array(await response.arrayBuffer());
        expect(
            new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        ).toBe(first.hash);
        expect(bytes.byteLength).toBe(first.size);
    });

    test("serves every image the scan returned, not only the first", async () => {
        const { files } = await scan(BATCH);
        expect(files).toHaveLength(4);

        for (const file of files) {
            const response = await get(file.hash);
            expect(response.status).toBe(200);
        }
    });

    test("refuses a hash it was never told about", async () => {
        const response = await get("0".repeat(64));

        expect(response.status).toBe(404);
        expect((await response.json()).code).toBe("ASSET_UNKNOWN");
    });

    test("distinguishes a file that has since gone from one never seen", async () => {
        const dir = await makeDirectory();
        const path = join(dir, "render.png");
        await copyFile(join(BATCH, "Anima_00001_.png"), path);

        const { files } = await scan(dir);
        expect(files).toHaveLength(1);

        // Registered while it existed, then removed: the app should hear about this
        // differently from a hash that means nothing, because it is the user's doing.
        await rm(path);
        const response = await get(files[0].hash);

        expect(response.status).toBe(410);
        expect((await response.json()).code).toBe("ASSET_MISSING");
    });
});
