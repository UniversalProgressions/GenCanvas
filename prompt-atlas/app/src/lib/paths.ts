/**
 * One path, in the browser, where the only authority on paths is the server.
 *
 * It exists for a single offer. `ROOT_MISSING` means a project file records a folder that has gone,
 * and the server's rule for that — written on `fromFolder`, and not invented here — is that a folder
 * someone *points at* is the project's location, whatever the record says. So the way out is to
 * point at the folder the file is in, and this is what computes it.
 */

/**
 * The folder that holds a path, or `undefined` when the path names no folder.
 *
 * `undefined` for a bare name, which is the honest answer rather than a lazy one: a name is resolved
 * under the server's projects root, so the folder a name is in is exactly the part this side cannot
 * spell. Names may contain separators (`sub/one`), and those are not bare, so they work.
 */
export function folderOf(path: string): string | undefined {
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    if (cut < 0) return undefined;

    const head = path.slice(0, cut);
    // A file at the very top of a POSIX tree has an empty prefix, and the folder holding it is the
    // root itself — not an empty string, which the server would read as a *relative* path and
    // resolve under its projects root, opening or starting a project somewhere else entirely.
    if (head === '') return '/';
    // The same mistake in the other direction, on the one platform where the separator comes after
    // the drive rather than before it: `C:\x` is in `C:\`, and `C:` alone is a relative path.
    return /^[A-Za-z]:$/.test(head) ? `${head}\\` : head;
}
