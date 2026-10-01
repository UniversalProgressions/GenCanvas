<script lang="ts">
  import type { ParamsComparison } from 'prompt-atlas-shared';
  import { t } from '../i18n/index.svelte';

  interface Props {
    fromName: string;
    toName: string;
    comparison: ParamsComparison;
    note: string;
    onnote: (note: string) => void;
    ondelete: () => void;
    onclose: () => void;
  }

  let {
    fromName,
    toName,
    comparison,
    note,
    onnote,
    ondelete,
    onclose,
  }: Props = $props();

  /**
   * Positive and negative tags are shown as separate groups: dropping `blurry`
   * from the positive prompt and dropping it from the negative prompt are very
   * different edits.
   */
  const tagGroups = $derived.by(() => {
    if (!comparison.comparable) return [];
    return [
      {
        key: 'positive-added',
        title: `${t('edge.positive')} · ${t('edge.added')}`,
        kind: 'added' as const,
        tags: comparison.prompt.added,
      },
      {
        key: 'positive-removed',
        title: `${t('edge.positive')} · ${t('edge.removed')}`,
        kind: 'removed' as const,
        tags: comparison.prompt.removed,
      },
      {
        key: 'negative-added',
        title: `${t('edge.negative')} · ${t('edge.added')}`,
        kind: 'added' as const,
        tags: comparison.negativePrompt.added,
      },
      {
        key: 'negative-removed',
        title: `${t('edge.negative')} · ${t('edge.removed')}`,
        kind: 'removed' as const,
        tags: comparison.negativePrompt.removed,
      },
    ].filter((group) => group.tags.length > 0);
  });
</script>

<aside class="inspector">
  <header>
    <div class="pair" title="{fromName} → {toName}">
      <span class="file">{fromName}</span>
      <span class="arrow">→</span>
      <span class="file">{toName}</span>
    </div>
    <button class="icon" onclick={onclose} aria-label={t('edge.close')}>×</button>
  </header>

  <label class="field">
    <span class="title">{t('edge.inspectorTitle')}</span>
    <textarea
      rows="3"
      placeholder={t('edge.notePlaceholder')}
      value={note}
      oninput={(event) => onnote(event.currentTarget.value)}
    ></textarea>
  </label>

  <div class="field">
    <span class="title">{t('edge.diffTitle')}</span>

    {#if !comparison.comparable}
      <p class="muted">{t('edge.incomparable')}</p>
    {:else if comparison.identical}
      <p class="muted">{t('edge.noDiff')}</p>
    {:else}
      {#if comparison.scalars.length > 0}
        <ul class="scalars">
          {#each comparison.scalars as difference (difference.key)}
            <li>
              <span class="key">{difference.label}</span>
              <span class="before">{difference.before ?? '—'}</span>
              <span class="arrow">→</span>
              <span class="after">{difference.after ?? '—'}</span>
            </li>
          {/each}
        </ul>
      {/if}

      {#each tagGroups as group (group.key)}
        <div class="tag-group">
          <span class="group-title">{group.title}</span>
          <div class="tags">
            {#each group.tags as tag, index (group.key + index)}
              <span class="tag" class:added={group.kind === 'added'}>
                {group.kind === 'added' ? '+' : '−'}{tag}
              </span>
            {/each}
          </div>
        </div>
      {/each}
    {/if}
  </div>

  <button class="delete" onclick={ondelete}>{t('edge.delete')}</button>
</aside>

<style>
  .inspector {
    position: absolute;
    left: 16px;
    bottom: 16px;
    width: 320px;
    max-height: 60vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
    font-size: 12px;
    z-index: 5;
  }

  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .pair {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    color: var(--text-dim);
  }

  .file {
    font-family: var(--mono);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 120px;
  }

  .arrow {
    flex: none;
    color: var(--text-dim);
  }

  .icon {
    flex: none;
    border: 0;
    background: transparent;
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    color: var(--text-dim);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-height: 0;
    overflow-y: auto;
  }

  .title {
    font-weight: 600;
    color: var(--text-dim);
  }

  textarea {
    font: inherit;
    resize: vertical;
    padding: 6px 7px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--surface-2);
    color: var(--text);
  }

  textarea:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }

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
    min-width: 84px;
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

  .delete {
    flex: none;
    padding: 5px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--surface-2);
    color: var(--danger);
    cursor: pointer;
  }
</style>
