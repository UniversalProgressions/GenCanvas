import type { ParamsComparison } from 'prompt-atlas-shared';
import { t } from '../i18n/index.svelte';

const MAX_SCALARS = 2;
const MAX_VALUE_CHARS = 14;
const MAX_NOTE_CHARS = 28;

/**
 * Ordered fragments of the one-line summary, most useful first.
 *
 * Scalar labels stay in the tool's own vocabulary (`Steps`, `CFG scale`) rather
 * than being translated: they are the names the user reads in their WebUI.
 */
export function comparisonParts(comparison: ParamsComparison): string[] {
  if (!comparison.comparable) return [t('edge.incomparable')];
  if (comparison.identical) return [t('edge.identical')];

  const parts: string[] = [];

  for (const scalar of comparison.scalars.slice(0, MAX_SCALARS)) {
    parts.push(
      `${scalar.label} ${shorten(scalar.before)}→${shorten(scalar.after)}`,
    );
  }
  const rest = comparison.scalars.length - MAX_SCALARS;
  if (rest > 0) parts.push(t('edge.scalarMore', { count: rest }));

  // The label stays compact, so positive and negative tag changes are counted
  // together here; the inspector breaks them apart.
  const added =
    comparison.prompt.added.length + comparison.negativePrompt.added.length;
  const removed =
    comparison.prompt.removed.length + comparison.negativePrompt.removed.length;
  const tagCounts: string[] = [];
  if (added > 0) tagCounts.push(`+${added}`);
  if (removed > 0) tagCounts.push(`−${removed}`);
  if (tagCounts.length > 0) {
    parts.push(`${tagCounts.join(' ')} ${t('edge.tagsUnit')}`);
  }

  return parts;
}

export function summarizeComparison(comparison: ParamsComparison): string {
  return comparisonParts(comparison).join(' · ');
}

/**
 * Drop whole fragments that do not fit rather than cutting one in half — a
 * half-rendered `+…` tells the user nothing. The inspector has the full story.
 */
export function summarizeComparisonFitting(
  comparison: ParamsComparison,
  maxWidth: number,
  fontSize: number,
): string {
  const parts = comparisonParts(comparison);
  const first = parts[0] ?? '';
  let text = first;

  for (const part of parts.slice(1)) {
    const candidate = `${text} · ${part}`;
    if (estimateTextWidth(candidate, fontSize) > maxWidth) break;
    text = candidate;
  }

  // Even a single fragment can be too long; that one does get truncated.
  return truncateToWidth(text, maxWidth, fontSize);
}

export function shortenNote(note: string): string {
  const trimmed = note.trim();
  return trimmed.length > MAX_NOTE_CHARS
    ? `${trimmed.slice(0, MAX_NOTE_CHARS - 1)}…`
    : trimmed;
}

// ---------------------------------------------------------------------------
// Width estimation for the SVG edge label
// ---------------------------------------------------------------------------
//
// The label is drawn as SVG `<rect>` + `<text>` rather than HTML, because the
// HTML containers SVG offers for this (`foreignObject`, and the library's
// portal-based `<EdgeLabel>`) both failed to render reliably here. SVG text
// cannot measure or wrap itself, so widths are estimated and the text is
// truncated to fit before it is drawn.

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6]/;

export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const char of text) {
    width += CJK.test(char) ? fontSize : fontSize * 0.55;
  }
  return width;
}

export function truncateToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
): string {
  if (estimateTextWidth(text, fontSize) <= maxWidth) return text;

  const ellipsisWidth = estimateTextWidth('…', fontSize);
  let kept = '';
  let width = 0;
  for (const char of text) {
    const charWidth = estimateTextWidth(char, fontSize);
    if (width + charWidth + ellipsisWidth > maxWidth) break;
    kept += char;
    width += charWidth;
  }
  return `${kept}…`;
}

function shorten(value: string | undefined): string {
  if (value === undefined) return '—';
  return value.length > MAX_VALUE_CHARS
    ? `${value.slice(0, MAX_VALUE_CHARS - 1)}…`
    : value;
}
