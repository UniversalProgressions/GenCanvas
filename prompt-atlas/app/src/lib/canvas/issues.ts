import {
  type AtlasBatch,
  type AtlasIssue,
  type AtlasIssueCode,
  type SkippedFile,
  c2paVendorLabels,
} from 'prompt-atlas-shared';
import { type MessageKey, t } from '../i18n/index.svelte';

const LABEL_KEYS = {
  'no-metadata': 'issue.no-metadata',
  'provenance-only': 'issue.provenance-only',
  'unsupported-format': 'issue.unsupported-format',
  'unrecognized-metadata': 'issue.unrecognized-metadata',
  corrupt: 'issue.corrupt',
  'unverified-batch': 'issue.unverified-batch',
  'params-differ': 'issue.params-differ',
  'asset-missing': 'issue.asset-missing',
  'asset-changed': 'issue.asset-changed',
} as const satisfies Record<AtlasIssueCode, MessageKey>;

const DETAIL_KEYS = {
  'no-metadata': 'issue.no-metadata.detail',
  'provenance-only': 'issue.provenance-only.detail',
  'unsupported-format': 'issue.unsupported-format.detail',
  'unrecognized-metadata': 'issue.unrecognized-metadata.detail',
  corrupt: 'issue.corrupt.detail',
  'unverified-batch': 'issue.unverified-batch.detail',
  'params-differ': 'issue.params-differ.detail',
  'asset-missing': 'issue.asset-missing.detail',
  'asset-changed': 'issue.asset-changed.detail',
} as const satisfies Record<AtlasIssueCode, MessageKey>;

export const SKIPPED_REASON_KEYS = {
  'not-an-image': 'skipped.reason.not-an-image',
  duplicate: 'skipped.reason.duplicate',
  'read-failed': 'skipped.reason.read-failed',
} as const satisfies Record<SkippedFile['reason'], MessageKey>;

export type IssueTone = 'neutral' | 'warn' | 'danger';

export function issueLabel(issue: AtlasIssue): string {
  switch (issue.code) {
    case 'unsupported-format':
      return t(LABEL_KEYS['unsupported-format'], {
        format: issue.container.toUpperCase(),
      });
    case 'params-differ':
      return t(LABEL_KEYS['params-differ'], {
        count: issue.differences.length,
      });
    default:
      return t(LABEL_KEYS[issue.code]);
  }
}

/** Tooltip text; for `params-differ` it lists the actual differences. */
export function issueDetail(issue: AtlasIssue): string {
  if (issue.code === 'params-differ') {
    const lines = issue.differences.map(
      (difference) =>
        `${difference.label}: ${difference.before ?? '—'} → ${difference.after ?? '—'}`,
    );
    return [t(DETAIL_KEYS['params-differ']), ...lines].join('\n');
  }
  if (issue.code === 'provenance-only') {
    return t(DETAIL_KEYS['provenance-only'], {
      vendor: vendorLabel(issue.detail),
    });
  }
  if (issue.code === 'corrupt') {
    return t(DETAIL_KEYS.corrupt, { detail: issue.detail ?? '—' });
  }
  if (issue.code === 'asset-missing' || issue.code === 'asset-changed') {
    return t(DETAIL_KEYS[issue.code], { path: issue.detail ?? '—' });
  }
  return t(DETAIL_KEYS[issue.code]);
}

export function issueTone(issue: AtlasIssue): IssueTone {
  switch (issue.code) {
    case 'corrupt':
    case 'asset-missing':
      // Danger rather than a warning: something is gone, and the user has to decide what to
      // do about it. A changed file is only a warning — nothing is lost, the picture is different.
      return 'danger';
    case 'unsupported-format':
    case 'unrecognized-metadata':
    case 'asset-changed':
    case 'params-differ':
      return 'warn';
    default:
      return 'neutral';
  }
}

const TONE_SEVERITY: Record<IssueTone, number> = {
  neutral: 0,
  warn: 1,
  danger: 2,
};

/**
 * The single tone a batch as a whole should carry: its worst issue. Cards show
 * every issue separately, but anything that renders one mark per batch — the
 * minimap square — needs one answer.
 */
export function batchTone(batch: AtlasBatch): IssueTone {
  let worst: IssueTone = 'neutral';
  for (const issue of batch.issues) {
    const tone = issueTone(issue);
    if (TONE_SEVERITY[tone] > TONE_SEVERITY[worst]) worst = tone;
  }
  return worst;
}

function vendorLabel(vendor: string | undefined): string {
  if (!vendor) return '—';
  const known: Record<string, string | undefined> = {
    openai: c2paVendorLabels.openai,
    google: c2paVendorLabels.google,
    unknown: c2paVendorLabels.unknown,
  };
  return known[vendor] ?? vendor;
}
