import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type AtlasProjectRecord,
  type ProjectEdge,
  type ProjectNode,
  type ProjectViewport,
} from './project';
import type { AtlasAsset } from './types';

/**
 * Reading a project file.
 *
 * Two shapes arrive here and neither is trusted: a `*.atlas.json` that may have been hand-edited or
 * may be a different tool's JSON altogether, and the record a save is about to write — the app's own
 * value, put through the same reader anyway, because the file it becomes is the one thing that has to
 * be right. Both are shapes of the same kind, so both go through one reader — and the reader
 * *rebuilds* the record field by field rather than passing the value along, which is also what keeps
 * unknown keys from riding into a file we write later.
 *
 * Field by field rather than whole-object, because the three problems are three different
 * sentences to a user: this is not one of our projects, this one is from a newer version,
 * this one is damaged here. A single "invalid project file" would leave someone staring at
 * a hand-edited JSON with nothing to go on.
 *
 * It lives here rather than beside either of its two callers because both of them need it and
 * neither owns it: this is the format, not the transport. `local-files.md` §3 is why it survived the
 * server's removal unchanged — a file a person picked from their own disk is no more trustworthy
 * than a request body was.
 */

export type ProjectProblem =
    /** Not an object, not our `format`, or no usable `version`. */
    | "NOT_A_PROJECT"
    /** Ours, but written by a format this build does not know how to read. */
    | "VERSION_TOO_NEW"
    /** Ours and a known version, but a field is not the shape it has to be. */
    | "MALFORMED";

export type ProjectRead =
    | { ok: true; record: AtlasProjectRecord }
    | { ok: false; code: ProjectProblem; message: string };

/** Thrown by the field readers below, so each can report without threading a result up. */
class Malformed extends Error {
    constructor(
        readonly field: string,
        problem: string,
    ) {
        super(`${field} ${problem}`);
        this.name = "Malformed";
    }
}

function object(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Malformed(field, "is not an object");
    }
    return value as Record<string, unknown>;
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string") throw new Malformed(field, "is not a string");
    return value;
}

function amount(value: unknown, field: string): number {
    // `Number.isFinite` also rejects `NaN`, which is a number and would break a canvas.
    if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Malformed(field, "is not a number");
    }
    return value;
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new Malformed(field, "is not a list");
    return value;
}

function maybeText(value: unknown, field: string): string | undefined {
    return value === undefined ? undefined : text(value, field);
}

function maybeAmount(value: unknown, field: string): number | undefined {
    return value === undefined ? undefined : amount(value, field);
}

function maybeFlag(value: unknown, field: string): boolean | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== "boolean") throw new Malformed(field, "is not true or false");
    return value;
}

/** One entry of `assets` — the same shape a project file stores for an image, nothing else. */
function asset(value: unknown, field: string): AtlasAsset {
    const entry = object(value, field);
    return {
        hash: text(entry.hash, `${field}.hash`),
        name: text(entry.name, `${field}.name`),
        size: amount(entry.size, `${field}.size`),
        path: maybeText(entry.path, `${field}.path`),
        mtime: maybeAmount(entry.mtime, `${field}.mtime`),
    };
}

function node(value: unknown, field: string): ProjectNode {
    const entry = object(value, field);
    return {
        id: text(entry.id, `${field}.id`),
        x: amount(entry.x, `${field}.x`),
        y: amount(entry.y, `${field}.y`),
        note: maybeText(entry.note, `${field}.note`),
        pivot: maybeFlag(entry.pivot, `${field}.pivot`),
        // Named here because this function is the door that drops what it does not name: a field the app
        // writes and this reader has never heard of survives exactly zero saves.
        cover: maybeText(entry.cover, `${field}.cover`),
        images: list(entry.images, `${field}.images`).map((image, index) =>
            text(image, `${field}.images[${index}]`),
        ),
    };
}

function edge(value: unknown, field: string): ProjectEdge {
    const entry = object(value, field);
    return {
        id: text(entry.id, `${field}.id`),
        source: text(entry.source, `${field}.source`),
        target: text(entry.target, `${field}.target`),
        note: maybeText(entry.note, `${field}.note`),
    };
}

function viewport(value: unknown, field: string): ProjectViewport {
    const entry = object(value, field);
    return {
        x: amount(entry.x, `${field}.x`),
        y: amount(entry.y, `${field}.y`),
        zoom: amount(entry.zoom, `${field}.zoom`),
    };
}

/** How a value looks to someone reading the refusal, including the ones JSON has no words for. */
function shown(value: unknown): string {
    return JSON.stringify(value) ?? String(value);
}

/**
 * Turn a parsed JSON value into a record, or say what is wrong with it.
 *
 * Refused rather than repaired, and refused rather than half-read: a project file is the
 * user's journal, and guessing which half of a damaged one they meant is how a journal
 * quietly loses a node. Unknown keys are the one thing ignored rather than refused — a file
 * from a future version carries a future `version` and is refused above, so anything else
 * extra came from a person editing by hand, and dropping it is the safe direction.
 */
export function parseRecord(value: unknown): ProjectRead {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {
            ok: false,
            code: "NOT_A_PROJECT",
            message: "not a JSON object",
        };
    }

    const file = value as Record<string, unknown>;
    if (file.format !== PROJECT_FORMAT) {
        return {
            ok: false,
            code: "NOT_A_PROJECT",
            message: `format is ${shown(file.format)}, not "${PROJECT_FORMAT}"`,
        };
    }

    const version = file.version;
    if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
        return {
            ok: false,
            code: "NOT_A_PROJECT",
            message: `version is ${shown(version)}`,
        };
    }

    // Checked before the fields, because the fields of a later format may legitimately look
    // wrong to this code — "damaged here" would send the user hunting for a fault that is
    // really just a newer file.
    if (version > PROJECT_VERSION) {
        return {
            ok: false,
            code: "VERSION_TOO_NEW",
            message: `format ${version}, and this build reads ${PROJECT_VERSION}`,
        };
    }

    try {
        return {
            ok: true,
            record: {
                format: PROJECT_FORMAT,
                version,
                root: text(file.root, "root"),
                name: text(file.name, "name"),
                savedAt: text(file.savedAt, "savedAt"),
                assets: list(file.assets, "assets").map((entry, index) =>
                    asset(entry, `assets[${index}]`),
                ),
                nodes: list(file.nodes, "nodes").map((entry, index) =>
                    node(entry, `nodes[${index}]`),
                ),
                edges: list(file.edges, "edges").map((entry, index) =>
                    edge(entry, `edges[${index}]`),
                ),
                viewport: viewport(file.viewport, "viewport"),
            },
        };
    } catch (error) {
        if (error instanceof Malformed) {
            return { ok: false, code: "MALFORMED", message: error.message };
        }
        throw error;
    }
}
