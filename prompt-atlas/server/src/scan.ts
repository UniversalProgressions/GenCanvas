import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import {
    hashBytes,
    isImageFileName,
    parseImageMetadata,
    type ContainerFormat,
    type GenerationParams,
    type GenerationSoftware,
    type MetadataStatus,
} from "prompt-atlas-shared";
import { rememberAsset } from "./registry";

/** One image the server has read: everything the canvas needs to place a node. */
export interface AssetDigest {
    /** Absolute, on the machine the server runs on. */
    path: string;
    name: string;
    size: number;
    /** Milliseconds, as `stat` reports them. A change detector, never an identity. */
    mtime: number;
    /** SHA-256 of the bytes — the value the browser computes for the same file. */
    hash: string;
    status: MetadataStatus;
    container: ContainerFormat;
    /** Absent when nothing readable was found. The digest still describes the file. */
    params?: GenerationParams | undefined;
    /**
     * Which tool wrote it. Not derivable from `params`, and the node card shows it.
     *
     * Everything a *dropped* image gets from a full parse is here except the two heavy
     * members — `raw` and `comfyNodes` — so a scanned node answers for itself without a
     * second request. The inspector fetches those two only when a section is opened.
     */
    software?: GenerationSoftware | undefined;
    /** A C2PA vendor, a decoder error: whatever the parser had to say in words. */
    detail?: string | undefined;
}

export interface SkippedEntry {
    path: string;
    reason: "unreadable";
}

export interface ScanResult {
    dir: string;
    /** Sorted by path, so the same directory always produces the same order. */
    files: AssetDigest[];
    skipped: SkippedEntry[];
}

export class ScanError extends Error {
    constructor(
        readonly code: "DIR_UNREADABLE" | "DIR_TOO_LARGE",
        message: string,
    ) {
        super(message);
        this.name = "ScanError";
    }
}

export interface ScanOptions {
    recursive?: boolean;
    /** How many images one scan will describe before giving up. */
    limit?: number;
}

const DEFAULT_LIMIT = 5000;

/**
 * Read every image in a directory.
 *
 * Read-only on purpose: it creates nothing and changes nothing. Whether those files
 * become nodes is the app's decision, not the server's.
 *
 * Every file is read, hashed and parsed in one pass, because hashing needs the bytes
 * anyway — and the hash is what makes a file the same file the last time the browser
 * saw it.
 */
export async function scanDirectory(
    dir: string,
    options: ScanOptions = {},
): Promise<ScanResult> {
    const paths = await collect(
        dir,
        options.recursive ?? true,
        options.limit ?? DEFAULT_LIMIT,
    );

    const files: AssetDigest[] = [];
    const skipped: SkippedEntry[] = [];

    for (const path of paths) {
        try {
            const digest = await describeAsset(path);
            // Reading a file is what makes its bytes servable under its hash later.
            rememberAsset(digest.hash, digest.path);
            files.push(digest);
        } catch {
            // One file the process cannot read is not a failed scan: keep going, and
            // report it rather than hiding it.
            skipped.push({ path, reason: "unreadable" });
        }
    }

    return { dir, files, skipped };
}

/** Read one file and turn it into a digest. Throws if it cannot be read at all. */
export async function describeAsset(path: string): Promise<AssetDigest> {
    const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
    const info = await stat(path);
    const metadata = await parseImageMetadata(bytes);

    return {
        path,
        name: basename(path),
        size: info.size,
        mtime: Math.round(info.mtimeMs),
        hash: await hashBytes(bytes),
        status: metadata.status,
        container: metadata.container,
        params: metadata.params,
        software: metadata.software,
        detail: metadata.detail,
    };
}

/** Absolute paths of every image at or under `dir`, sorted. */
async function collect(
    dir: string,
    recursive: boolean,
    limit: number,
): Promise<string[]> {
    const found: string[] = [];
    await walk(dir, recursive, limit, found, true);
    return found.sort();
}

async function walk(
    dir: string,
    recursive: boolean,
    limit: number,
    found: string[],
    isRoot = false,
): Promise<void> {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
        // The directory the user asked for is their mistake to hear about; one buried
        // inside it is not worth failing the whole scan for.
        if (isRoot) {
            throw new ScanError(
                "DIR_UNREADABLE",
                `Cannot read ${dir}: ${(error as Error).message}`,
            );
        }
        return;
    }

    for (const entry of entries) {
        // Hidden entries are caches, sync droppings and thumbnail folders.
        if (entry.name.startsWith(".")) continue;

        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (recursive) await walk(path, recursive, limit, found);
            continue;
        }
        if (!entry.isFile() || !isImageFileName(entry.name)) continue;

        if (found.length >= limit) {
            throw new ScanError(
                "DIR_TOO_LARGE",
                `${dir} holds more than ${limit} images`,
            );
        }
        found.push(path);
    }
}
