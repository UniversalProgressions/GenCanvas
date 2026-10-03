<script lang="ts">
    import type { RawEntry } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";

    interface Props {
        title: string;
        /**
         * A thunk, not an array: pretty-printing a ComfyUI workflow is real work, and for a
         * scanned image the bytes are not even here yet — the fetch has to happen before
         * there is anything to format.
         *
         * `null` means the bytes could not be read at all, which is a different thing from
         * an empty list, and the two get different words below.
         */
        load: () => RawEntry[] | null | Promise<RawEntry[] | null>;
    }

    let { title, load }: Props = $props();

    let open = $state(false);
    let entries = $state<RawEntry[]>([]);
    /**
     * Not called `state`: a variable of that name makes `$state` read as a store subscription
     * on it, and the rune above stops resolving.
     */
    let phase = $state<"idle" | "loading" | "ready" | "unavailable">("idle");

    /**
     * Read on open, once.
     *
     * `ontoggle` rather than an effect on `open`: this belongs to the moment the section
     * opens, not to every change of the flag. The section is also the only thing that wants
     * the heavy members, so it is the only thing that pays for them.
     */
    async function handleToggle(event: Event) {
        /*
         * The element's own `open`, never the bound state.
         *
         * Svelte's `bind:open` writes that state from the *same* `toggle` event, and its listener
         * runs after this one — so reading it here sees what it was before the click, and the section
         * never loads: it opens, `handleToggle` returns, and the panel says "nothing to show" for as
         * long as it is open. Measured: the handler ran once with `open=false`, and the idle phase was
         * what the section went on rendering.
         */
        const expanded = (event.currentTarget as HTMLElement & { open: boolean })
            .open;

        if (!expanded || phase !== "idle") return;

        phase = "loading";
        const result = await load();

        if (result === null) {
            phase = "unavailable";
            return;
        }

        entries = result;
        phase = "ready";
    }
</script>

<details class="dump" bind:open ontoggle={handleToggle}>
    <summary>{title}</summary>
    {#if open}
        {#if phase === "loading"}
            <p class="note">{t("inspector.dumpLoading")}</p>
        {:else if phase === "unavailable"}
            <p class="note">{t("inspector.dumpUnavailable")}</p>
        {:else if entries.length === 0}
            <p class="note">{t("inspector.dumpEmpty")}</p>
        {:else}
            <div class="entries">
                {#each entries as entry, index (entry.label + index)}
                    <div class="entry">
                        <span class="label">{entry.label}</span>
                        <pre>{entry.text}</pre>
                    </div>
                {/each}
            </div>
        {/if}
    {/if}
</details>

<style>
    .dump {
        border: 1px solid var(--border);
        border-radius: 8px;
        background: var(--surface-2);
    }

    summary {
        padding: 6px 8px;
        cursor: pointer;
        color: var(--text-dim);
        font-weight: 600;
    }

    .entries {
        padding: 0 8px 8px;
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    /* Shown until the section has read something, or instead of it when it could not. */
    .note {
        margin: 0;
        padding: 0 8px 8px;
        color: var(--text-dim);
        font-size: 12px;
    }

    .label {
        display: block;
        margin-bottom: 2px;
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 11px;
    }

    pre {
        margin: 0;
        padding: 6px;
        max-height: 280px;
        overflow: auto;
        border-radius: 6px;
        background: var(--surface);
        color: var(--text);
        font-family: var(--mono);
        font-size: 11px;
        line-height: 1.5;
        white-space: pre;
    }
</style>
