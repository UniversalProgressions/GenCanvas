<script lang="ts">
    import { splitPromptTags } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";

    interface Props {
        title: string;
        text: string;
    }

    let { title, text }: Props = $props();

    /**
     * One tag per line rather than a wall of comma-separated text — a 40-tag
     * prompt is unreadable otherwise, and splitting is what the diff does anyway.
     */
    const tags = $derived(splitPromptTags(text));
</script>

<div class="prompt">
    <span class="title">{title}</span>
    {#if tags.length === 0}
        <p class="empty">{t("inspector.promptEmpty")}</p>
    {:else}
        <ol>
            {#each tags as tag, index (index)}
                <li title={tag}>{tag}</li>
            {/each}
        </ol>
    {/if}
</div>

<style>
    .title {
        display: block;
        margin-bottom: 4px;
        color: var(--text-dim);
        font-weight: 600;
    }

    .empty {
        margin: 0;
        color: var(--text-dim);
    }

    ol {
        margin: 0;
        padding: 0;
        list-style: none;
        display: flex;
        flex-direction: column;
        gap: 1px;
        max-height: 240px;
        overflow-y: auto;
    }

    li {
        font-family: var(--mono);
        font-size: 12px;
        overflow-wrap: anywhere;
    }
</style>
