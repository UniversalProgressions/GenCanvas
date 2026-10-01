<script lang="ts">
    import type { ParamsComparison } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";

    interface Props {
        comparison: ParamsComparison;
    }

    let { comparison }: Props = $props();

    /**
     * Positive and negative tags are separate groups: dropping `blurry` from the
     * positive prompt and dropping it from the negative prompt are very different
     * edits.
     */
    const tagGroups = $derived.by(() => {
        if (!comparison.comparable) return [];
        return [
            {
                key: "positive-added",
                title: `${t("edge.positive")} · ${t("edge.added")}`,
                kind: "added" as const,
                tags: comparison.prompt.added,
            },
            {
                key: "positive-removed",
                title: `${t("edge.positive")} · ${t("edge.removed")}`,
                kind: "removed" as const,
                tags: comparison.prompt.removed,
            },
            {
                key: "negative-added",
                title: `${t("edge.negative")} · ${t("edge.added")}`,
                kind: "added" as const,
                tags: comparison.negativePrompt.added,
            },
            {
                key: "negative-removed",
                title: `${t("edge.negative")} · ${t("edge.removed")}`,
                kind: "removed" as const,
                tags: comparison.negativePrompt.removed,
            },
        ].filter((group) => group.tags.length > 0);
    });
</script>

{#if !comparison.comparable}
    <p class="muted">{t("edge.incomparable")}</p>
{:else if comparison.identical}
    <p class="muted">{t("edge.noDiff")}</p>
{:else}
    {#if comparison.scalars.length > 0}
        <ul class="scalars">
            {#each comparison.scalars as difference (difference.key)}
                <li>
                    <span class="key">{difference.label}</span>
                    <span class="before">{difference.before ?? "—"}</span>
                    <span class="arrow">→</span>
                    <span class="after">{difference.after ?? "—"}</span>
                </li>
            {/each}
        </ul>
    {/if}

    {#each tagGroups as group (group.key)}
        <div class="tag-group">
            <span class="group-title">{group.title}</span>
            <div class="tags">
                {#each group.tags as tag, index (group.key + index)}
                    <span class="tag" class:added={group.kind === "added"}>
                        {group.kind === "added" ? "+" : "−"}{tag}
                    </span>
                {/each}
            </div>
        </div>
    {/each}
{/if}

<style>
    .muted {
        margin: 0;
        color: var(--text-dim);
    }

    .scalars {
        margin: 0;
        padding: 0;
        list-style: none;
        display: flex;
        flex-direction: column;
        gap: 3px;
    }

    .scalars li {
        display: flex;
        align-items: baseline;
        gap: 6px;
    }

    .key {
        flex: none;
        min-width: 88px;
        color: var(--text-dim);
    }

    .before {
        color: var(--danger);
        text-decoration: line-through;
        overflow-wrap: anywhere;
    }

    .after {
        color: var(--accent);
        overflow-wrap: anywhere;
    }

    .tag-group {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-top: 8px;
    }

    .group-title {
        color: var(--text-dim);
    }

    .tags {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
    }

    .tag {
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--danger-soft);
        color: var(--danger);
        font-family: var(--mono);
        font-size: 11px;
        overflow-wrap: anywhere;
    }

    .tag.added {
        background: var(--accent-soft);
        color: var(--accent);
    }
</style>
