import { describe, expect, test } from "bun:test";
import {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    type AtlasProjectRecord,
} from "prompt-atlas-shared";
import { parseRecord } from "../src/project";

/**
 * Reading a project file back.
 *
 * What is on trial is the difference between the three refusals, since they are three
 * different sentences to a user, and the field path in the message, since the file being
 * read may well be one someone edited by hand.
 */
const HASH_A = "71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73";
const HASH_B = "93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b7371c480df";

function project(): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root: "/home/apboi/atlas-projects/myproj",
        name: "myproj",
        savedAt: "2026-10-02T09:00:00.000Z",
        assets: [
            {
                hash: HASH_A,
                name: "render-0001.png",
                size: 1431817,
                path: "assets/render-0001-71c480df.png",
                mtime: 1759300000000,
            },
            // Collected never: it has no home on disk, and the record must be able to say so.
            { hash: HASH_B, name: "render-0002.png", size: 900000 },
        ],
        nodes: [
            {
                id: "n_1",
                x: 120,
                y: 40,
                note: "started here",
                pivot: true,
                images: [HASH_A],
            },
            { id: "n_2", x: 300, y: 90, images: [HASH_B] },
        ],
        edges: [
            { id: "e_1", source: "n_1", target: "n_2", note: "changed the lora" },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
    };
}

/** Through JSON, so the test reads what a file on disk would actually hold. */
function throughFile(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value));
}

function damaged(change: (file: Record<string, unknown>) => void): unknown {
    const file = throughFile(project()) as Record<string, unknown>;
    change(file);
    return file;
}

describe("parseRecord", () => {
    test("reads back exactly what was written", () => {
        const original = project();
        const read = parseRecord(throughFile(original));

        expect(read).toEqual({ ok: true, record: original });
    });

    test("keeps a node's cover, because this reader is the door that drops things", () => {
        // A field the app writes and this function has never heard of survives exactly zero saves:
        // the reader rebuilds each node from the keys it names. So the pin has to be listed here,
        // not merely typed in `shared`, or the user pins a cover, saves, and reopens to nothing.
        const original = project();
        original.nodes[0]!.cover = HASH_A;

        const read = parseRecord(throughFile(original));

        expect(read).toEqual({ ok: true, record: original });
        // The membership question — does the node hold this hash? — is the app's to ask, on the way
        // into the canvas. This reader knows about shapes, and a string is the shape of a cover.
        expect(read.ok && read.record.nodes[0]?.cover).toBe(HASH_A);
    });

    test("refuses a cover that is not a hash at all, naming the field", () => {
        const read = parseRecord(
            damaged((file) => {
                const nodes = file.nodes as Array<Record<string, unknown>>;
                nodes[0]!.cover = 42;
            }),
        );

        expect(read).toMatchObject({ ok: false, code: "MALFORMED" });
        if (read.ok) return;
        expect(read.message).toContain("nodes[0].cover");
    });

    test("refuses a JSON that is not one of ours", () => {
        expect(parseRecord({ hello: "world" })).toEqual({
            ok: false,
            code: "NOT_A_PROJECT",
            message: `format is undefined, not "${PROJECT_FORMAT}"`,
        });
        expect(parseRecord("prompt-atlas")).toMatchObject({
            ok: false,
            code: "NOT_A_PROJECT",
        });
    });

    test("refuses a version it cannot read, and says which", () => {
        const read = parseRecord(
            damaged((file) => {
                file.version = PROJECT_VERSION + 1;
            }),
        );

        expect(read).toMatchObject({ ok: false, code: "VERSION_TOO_NEW" });
        if (read.ok) return;
        expect(read.message).toContain(`format ${PROJECT_VERSION + 1}`);
        expect(read.message).toContain(`reads ${PROJECT_VERSION}`);
    });

    test("says a newer version is newer, not damaged", () => {
        // The fields of a later format may look wrong to this code. Reported as damage, the
        // user would go hunting for a fault that is really just a newer file.
        const read = parseRecord(
            damaged((file) => {
                file.version = PROJECT_VERSION + 1;
                file.viewport = "somewhere";
            }),
        );

        expect(read).toMatchObject({ ok: false, code: "VERSION_TOO_NEW" });
    });

    test("names the field that is the wrong shape", () => {
        const read = parseRecord(
            damaged((file) => {
                const nodes = file.nodes as Record<string, unknown>[];
                nodes[0]!.images = [HASH_A, 7];
            }),
        );

        expect(read).toMatchObject({ ok: false, code: "MALFORMED" });
        if (read.ok) return;
        expect(read.message).toBe("nodes[0].images[1] is not a string");
    });

    test("names a missing field too, rather than accepting undefined", () => {
        const read = parseRecord(
            damaged((file) => {
                const assets = file.assets as Record<string, unknown>[];
                delete assets[1]!.hash;
            }),
        );

        expect(read).toMatchObject({ ok: false, code: "MALFORMED" });
        if (read.ok) return;
        expect(read.message).toBe("assets[1].hash is not a string");
    });

    test("refuses a number that is not a number to a canvas", () => {
        const read = parseRecord(
            damaged((file) => {
                file.viewport = { x: 0, y: 0, zoom: Number.NaN };
            }),
        );

        expect(read).toMatchObject({ ok: false, code: "MALFORMED" });
        if (read.ok) return;
        expect(read.message).toBe("viewport.zoom is not a number");
    });

    test("ignores keys it does not know, and does not pass them on", () => {
        const read = parseRecord(
            damaged((file) => {
                file.addedByHand = true;
                (file.nodes as Record<string, unknown>[])[0]!.colour = "red";
            }),
        );

        expect(read.ok).toBe(true);
        if (!read.ok) return;
        expect(read.record).not.toHaveProperty("addedByHand");
        expect(read.record.nodes[0]).not.toHaveProperty("colour");
    });

    test("leaves an asset with no home on disk absent, not zero", () => {
        const read = parseRecord(throughFile(project()));

        expect(read.ok).toBe(true);
        if (!read.ok) return;

        // In memory the two spellings differ — the reader fills in every field it knows — but
        // the rule is about the file, and JSON has no way to write "present but undefined".
        // §7 in the design reads a `path` being there as proof of a home on disk; that reading
        // has to hold for what is written, and this is where it is pinned.
        const uncollected = read.record.assets[1]!;
        expect(uncollected.path).toBeUndefined();
        expect(uncollected.mtime).toBeUndefined();

        const written = JSON.parse(JSON.stringify(uncollected));
        expect("path" in written).toBe(false);
        expect("mtime" in written).toBe(false);
    });
});
