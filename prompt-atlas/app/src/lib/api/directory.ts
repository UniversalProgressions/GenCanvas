import type { Treaty } from "@elysiajs/eden";
import {
    buildBatches,
    createId,
    type AtlasBatch,
    type AtlasImage,
    type ParsedMetadata,
    type SkippedFile,
} from "prompt-atlas-shared";
import { isAbort } from "../deadline";
import type {
    DirectoryImport,
    DirectoryImportCode,
    DirectoryImportFailure,
    DirectorySource,
} from "../directory-source";
import { client } from "./client";

/**
 * The digest the server sends, as Eden infers it from the route.
 *
 * Deliberately not written out by hand: a hand-written copy would be a second description
 * of the server's response, and the first time the two drifted the browser would find out
 * at runtime.
 */
export type ScanResult = Treaty.Data<typeof client.import.scan.post>;
export type AssetDigest = ScanResult["files"][number];

/** What one import turned into, or why it turned into nothing. */
export type { DirectoryImport } from "../directory-source";

/**
 * Turn one scan into batches, exactly as a drop turns files into batches.
 *
 * The metadata built here is the light one, and that is the whole point of this module. A
 * digest carries everything grouping and the issue badges read — status, container,
 * software, params, detail — and nothing else, because the two heavy members (`raw` and
 * `comfyNodes`) are wanted by exactly one expanded section of the inspector, which fetches
 * them itself. Sending them here would make a scan of a thousand files a 29 MB response
 * (§10 of the design).
 *
 * `path` and `mtime` are the other half of the difference: a dropped file has bytes and
 * nothing else, a scanned one has a location and no bytes in the browser. That absence is
 * not recorded anywhere — it is what `localFile()` returning undefined means, and it is how
 * the inspector knows to go and fetch.
 */
export function batchesFromScan(
    scan: ScanResult,
    alreadySeen: ReadonlySet<string>,
): { batches: AtlasBatch[]; skipped: SkippedFile[] } {
    const images: AtlasImage[] = [];
    const skipped: SkippedFile[] = [];
    const seen = new Set(alreadySeen);

    for (const digest of scan.files) {
        // The same rule as a drop: seeing a file twice is reported, not silently ignored.
        if (seen.has(digest.hash)) {
            skipped.push({ fileName: digest.name, reason: "duplicate" });
            continue;
        }
        seen.add(digest.hash);
        images.push(imageFromDigest(digest));
    }

    for (const entry of scan.skipped) {
        // The server could not read the file at all — the same fact as a drop whose bytes
        // would not come off the disk, so it reads the same in the panel.
        skipped.push({ fileName: nameOf(entry.path), reason: "read-failed" });
    }

    return { batches: buildBatches(images), skipped };
}

/** Read a directory on the machine the server runs on. */
export const importDirectory: DirectorySource = async (
    dir,
    alreadySeen,
    signal,
) => {
    let response;
    try {
        response = await client.import.scan.post(
            { dir },
            { fetch: { signal: signal ?? null } },
        );
    } catch (cause) {
        // A refused connection, not a refusal. There is no health route by design: a call
        // that cannot be made is already the answer.
        if (signal?.aborted === true || isAbort(cause)) return aborted();
        return { ok: false, code: "UNREACHABLE", message: String(cause) };
    }

    // Checked before the error, for the reason `project.ts` gives: an aborted fetch is one of the
    // failures Eden wraps into an error object, and calling that "the server refused the import"
    // would be a different wrong answer.
    if (signal?.aborted === true) return aborted();

    if (response.error) {
        // A connection that never happened arrives as `503`, not as a throw — measured while adding
        // the project layer, and the same mistake was here: without this, an offline backend read as
        // "the server refused the import" and the `UNREACHABLE` branch was dead code.
        //
        // The status is read through a `number` because the route declares `413 | 422`, and the
        // compiler is right that `503` is not one of them — it is simply wrong that it cannot
        // happen, since the failure comes from the transport rather than from a route.
        const status: number = response.error.status;
        if (status === 503) {
            return {
                ok: false,
                code: "UNREACHABLE",
                message: String(response.error.value),
            };
        }

        const { code, message } = refusal(response.error.value);
        return { ok: false, code, message };
    }

    return { ok: true, ...batchesFromScan(response.data, alreadySeen) };
};

function imageFromDigest(digest: AssetDigest): AtlasImage {
    const metadata: ParsedMetadata = {
        status: digest.status,
        container: digest.container,
        software: digest.software,
        params: digest.params,
        detail: digest.detail,
    };

    return {
        id: createId("img"),
        asset: {
            hash: digest.hash,
            name: digest.name,
            size: digest.size,
            // Absolute, because a scan answers about a directory, not about a project. A
            // save relativises whatever sits under the project root.
            path: digest.path,
            mtime: digest.mtime,
        },
        metadata,
        params: digest.params,
        seed: digest.params?.sampling.seed,
    };
}

/** The last segment of a path the server reported, for a row that has to name a file. */
function nameOf(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
}

/**
 * Read the server's refusal.
 *
 * The route answers with its own codes (`DIR_UNREADABLE`, `DIR_TOO_LARGE`) so the app can
 * say something useful. Anything else is a surprise, and saying so is better than inventing
 * a reason.
 */
/** Stopped, by the user or by its deadline. Which one is not visible from inside a call. */
function aborted(): DirectoryImportFailure {
    return { ok: false, code: "ABORTED", message: "stopped" };
}

function refusal(value: unknown): DirectoryImportFailure {
    // Fallbacks first, so every branch below only has to narrow.
    const fallback: DirectoryImportFailure = {
        ok: false,
        code: "REQUEST_FAILED",
        message: "",
    };
    if (value === null || typeof value !== "object" || !("code" in value)) {
        return fallback;
    }

    const { code, message } = value as { code: unknown; message: unknown };
    if (code !== "DIR_UNREADABLE" && code !== "DIR_TOO_LARGE") return fallback;

    return {
        ok: false,
        code,
        message: typeof message === "string" ? message : "",
    };
}
