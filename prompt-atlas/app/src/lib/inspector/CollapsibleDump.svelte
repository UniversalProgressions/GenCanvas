<script lang="ts">
    import type { RawEntry } from "prompt-atlas-shared";

    interface Props {
        title: string;
        /**
         * A thunk, not an array: pretty-printing a ComfyUI workflow is real work,
         * and it should only happen once the user actually opens the section.
         */
        load: () => RawEntry[];
    }

    let { title, load }: Props = $props();

    let open = $state(false);
    const entries = $derived(open ? load() : []);
</script>

<details class="dump" bind:open>
    <summary>{title}</summary>
    {#if open}
        <div class="entries">
            {#each entries as entry, index (entry.label + index)}
                <div class="entry">
                    <span class="label">{entry.label}</span>
                    <pre>{entry.text}</pre>
                </div>
            {/each}
        </div>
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
