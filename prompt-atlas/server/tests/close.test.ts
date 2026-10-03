import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server as app } from "../src/app";
import { closeSession, openSession } from "../src/sessions";

/**
 * Giving a token back.
 *
 * What is on trial is not that a token disappears — `sessions.test.ts` covers the registry.
 * It is that the *route* leaves the project unusable to that token and only to that token, and
 * that it never complains, because the caller is a page that is going away and a second
 * complaint has nowhere to land.
 */
const roots: string[] = [];
const tokens: string[] = [];

async function project(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "atlas-close-"));
    roots.push(root);
    const session = openSession(root, join(root, "proj.atlas.json"));
    tokens.push(session.token);
    return session.token;
}

function post(path: string, body: unknown): Promise<Response> {
    return app.handle(
        new Request(`http://localhost/api/atlas${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
        }),
    );
}

const close = (token: string) => post("/project/close", { token });

/** The cheapest call that only works for an open project: an empty batch needs no bytes. */
const write = (token: string) => post("/assets", { token, files: [] });

afterEach(async () => {
    while (tokens.length > 0) closeSession(tokens.pop() as string);
    while (roots.length > 0) {
        await rm(roots.pop() as string, { recursive: true, force: true });
    }
});

describe("POST /project/close", () => {
    test("a token that has been given back can no longer write", async () => {
        const token = await project();
        expect((await write(token)).status).toBe(200);

        const response = await close(token);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ open: false });

        const refused = await write(token);
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ code: "PROJECT_NOT_OPEN" });
    });

    test("closing one tab leaves the other tab's project alone", async () => {
        const first = await project();
        const second = await project();

        await close(first);

        expect((await write(first)).status).toBe(409);
        // The whole reason a token exists: two tabs, two projects, and one closing must not
        // take the other's away.
        expect((await write(second)).status).toBe(200);
    });

    test("says the same thing to a token it never issued, or to the same one twice", async () => {
        const token = await project();

        const never = await close("00000000-0000-4000-8000-000000000000");
        const once = await close(token);
        const twice = await close(token);

        // A page on its way out fires this from more than one event, and there is nothing to
        // report: after each of these the token is not open, which is all the caller wanted.
        for (const response of [never, once, twice]) {
            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ open: false });
        }
    });
});
