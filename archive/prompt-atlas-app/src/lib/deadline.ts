/**
 * How long a call may take, and how a user's stop composes with it.
 *
 * Two ways a call ends without an answer, and they are different sentences to a user: the budget ran
 * out, or they stopped it. Only one signal reaches the call, because that is all a fetch takes, so
 * which of the two fired is remembered here — next to the number that decided it, and in the hands of
 * whoever set the budget. The work that received the signal can only say "aborted", and that is all it
 * should try to say.
 *
 * **The reason for the number changed with the cutover, and the number did not.** It used to be a
 * ceiling below the server's own idle timeout — past that the runtime closed the connection and the
 * app saw a `503`, which reads exactly like a dead server (`docs/platform/api-wiring.md`). There is no wire and
 * no idle timeout now. What the budget bounds instead is the one thing left that can run long: the
 * loop over a project's assets, and the writes a save makes before its record. The measurement behind
 * it is the same one — a 5000-file scan at 10.6 ms/image is about 53 s, so 110 s is twice the worst
 * case the design allows.
 */
export const PROJECT_BUDGET_MS = 110_000;

export type DeadlineEnd = 'stopped' | 'timed-out';

export interface Deadline {
    /** Handed to the call. Aborts when the user stops it, or when the budget runs out. */
    readonly signal: AbortSignal;
    /** Ask this operation to stop. */
    stop(): void;
    /** Which of the two ended it, once it has ended; `undefined` while it is still running. */
    ended(): DeadlineEnd | undefined;
    /** Stop the clock. Every path that finishes a call has to call this. */
    release(): void;
}

export function deadline(budgetMs: number): Deadline {
    const stopped = new AbortController();
    const expired = new AbortController();
    const clock = setTimeout(() => expired.abort(), budgetMs);

    return {
        signal: AbortSignal.any([stopped.signal, expired.signal]),
        stop: () => stopped.abort(),
        ended: () =>
            stopped.signal.aborted
                ? 'stopped'
                : expired.signal.aborted
                  ? 'timed-out'
                  : undefined,
        // The timer is what has to be released, not the signal. An 110-second `setTimeout` left
        // running keeps a node-ish process alive and gives a browser something to settle for, and
        // every call that returns — including the ones that fail — is done with its budget.
        release: () => clearTimeout(clock),
    };
}

/**
 * Whether a thrown error is an abort rather than a failure.
 *
 * Not used, and kept out of the sources on purpose. Eden wraps a failed fetch into an error object
 * rather than letting it out (measured — Trap 6 in `docs/platform/api-wiring.md`), so a caught `AbortError`
 * never arrives; what every call checks instead is `signal.aborted`, which is true in both paths and
 * is the fact the caller actually cares about.
 */
export function isAbort(cause: unknown): boolean {
    return cause instanceof Error && cause.name === 'AbortError';
}
