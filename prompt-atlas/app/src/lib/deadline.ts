/**
 * How long a call may take, and how a user's stop composes with it.
 *
 * Two ways a call ends without an answer, and they are different sentences to a user: the budget ran
 * out, or they stopped it. Only one signal reaches the call, because that is all a fetch takes, so
 * which of the two fired is remembered here — next to the number that decided it, and in the hands of
 * whoever set the budget. The source that received the signal can only say "aborted", and that is all
 * it should try to say.
 *
 * The budgets are derived rather than guessed. The tool's idle timeout is 120 seconds — the worst case
 * the design allows is a 5000-file scan at 10.6 ms/image, about 53 s, and the measured behaviour of
 * the runtime's own default is in `docs/api-wiring.md`. A client deadline has to sit **below** that
 * ceiling: past it the runtime closes the connection first, and what the app sees is a `503`, which is
 * the same answer a dead server gives. Letting the client's own deadline win means the message the user
 * reads is true.
 */
export const PROJECT_BUDGET_MS = 110_000;
export const UPLOAD_BUDGET_MS = 60_000;
export const SCAN_BUDGET_MS = 110_000;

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
 * rather than letting it out (measured — Trap 6 in `docs/api-wiring.md`), so a caught `AbortError`
 * never arrives; what every call checks instead is `signal.aborted`, which is true in both paths and
 * is the fact the caller actually cares about.
 */
export function isAbort(cause: unknown): boolean {
    return cause instanceof Error && cause.name === 'AbortError';
}
