import type { BytesDigest } from '@sdtoolbox/shared'

/** What one project asset became when the client fetched it from the server. */
export interface AssetReport {
  hash: string
  state: 'unchanged' | 'changed' | 'missing'
  note?: string | undefined
  digest?: (BytesDigest & { size: number; mtime: number }) | undefined
  file?: File | undefined
}
