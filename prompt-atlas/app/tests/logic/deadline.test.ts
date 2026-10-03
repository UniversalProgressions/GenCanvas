import { describe, expect, test, vi } from 'vitest';
import { deadline } from '../../src/lib/deadline';

/**
 * The budget, and the two ways a call can end without an answer.
 *
 * Which of the two it was is the whole reason this module exists: the signal that reaches a call
 * cannot say, and the caller that set the number can. The last test is the one that is easy to get
 * wrong and hard to notice — a timer nobody cleared is invisible until it is holding a process open.
 */
describe('deadline', () => {
    test('hands the call a signal that has not fired', () => {
        const budget = deadline(1_000);
        try {
            expect(budget.signal.aborted).toBe(false);
            expect(budget.ended()).toBeUndefined();
        } finally {
            budget.release();
        }
    });

    test('stopping it aborts the signal and says that is what happened', () => {
        const budget = deadline(1_000);
        try {
            budget.stop();

            expect(budget.signal.aborted).toBe(true);
            expect(budget.ended()).toBe('stopped');
        } finally {
            budget.release();
        }
    });

    test('running out of budget is a different ending from being stopped', async () => {
        const budget = deadline(10);
        try {
            await vi.waitFor(() => expect(budget.signal.aborted).toBe(true), {
                timeout: 1_000,
            });

            // Not "stopped": nobody asked for this, and the notice has to say so.
            expect(budget.ended()).toBe('timed-out');
        } finally {
            budget.release();
        }
    });

    test('releasing it stops the clock, so nothing is left ticking', async () => {
        const budget = deadline(20);
        budget.release();

        await new Promise((resolve) => setTimeout(resolve, 60));

        expect(budget.signal.aborted).toBe(false);
        expect(budget.ended()).toBeUndefined();
    });
});
