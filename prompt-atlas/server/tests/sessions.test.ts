import { afterEach, describe, expect, test } from "bun:test";
import {
    closeSession,
    findSession,
    isOpen,
    openSession,
    type ProjectSession,
} from "../src/sessions";

/**
 * Which project a call is about.
 *
 * The whole point of a token is that a request never names a path it acts on, so the things
 * worth pinning are that a token addresses one project and no other, that two tabs on one
 * project are two sessions rather than one shared one, and that a folder cannot be made to look
 * like two.
 */
const ROOT = "/home/apboi/atlas-projects/myproj";
const FILE = `${ROOT}/myproj.atlas.json`;

/** The registry outlives a test, so every session a test opens is closed after it. */
const opened: string[] = [];

function open(root = ROOT, file = FILE): ProjectSession {
    const session = openSession(root, file);
    opened.push(session.token);
    return session;
}

afterEach(() => {
    while (opened.length > 0) closeSession(opened.pop() as string);
});

describe("sessions", () => {
    test("a token addresses the project it was issued for", () => {
        const session = open();

        expect(findSession(session.token)).toEqual({
            token: session.token,
            root: ROOT,
            file: FILE,
        });
    });

    test("a token this server never issued addresses nothing", () => {
        expect(
            findSession("00000000-0000-4000-8000-000000000000"),
        ).toBeUndefined();
    });

    test("two tabs on one project are two sessions, and both stay open", () => {
        const first = open();
        const second = open();

        expect(second.token).not.toBe(first.token);
        // Closing one must not take the other's project away: that is the difference between
        // two tabs and one shared token.
        closeSession(first.token);
        expect(findSession(first.token)).toBeUndefined();
        expect(findSession(second.token)?.root).toBe(ROOT);
    });

    test("says whether a folder is already open, and says no for one that is not", () => {
        expect(isOpen("/home/apboi/atlas-projects/never-opened")).toBe(false);

        const session = open();
        expect(isOpen(ROOT)).toBe(true);

        closeSession(session.token);
        expect(isOpen(ROOT)).toBe(false);
    });

    test("one folder, however it is spelled", () => {
        const session = open(`${ROOT}/`, `${ROOT}/./myproj.atlas.json`);

        // Both spellings are the same folder and the same file, so a tab must not be told
        // `alreadyOpen` about itself, nor be able to hold two sessions for one project.
        expect(session.root).toBe(ROOT);
        expect(session.file).toBe(FILE);
        expect(isOpen(ROOT)).toBe(true);
    });
});
