export type StorageAssetStatus = 'live' | 'snapshot' | 'linked' | 'orphan'

export interface StorageAssetSummary {
    hash: string
    mime: string
    size: number
    name: string
    status: StorageAssetStatus
    projects: string[]
    live: boolean
    snapshot: boolean
    linked: boolean
    filePresent: boolean
}

export interface StorageProjectSummary {
    id: string
    name: string
    kind: 'atlas' | 'manga'
    assets: number
    bytes: number
    snapshots: number
    snapshotBytes: number
}

export interface StorageTotals {
    assets: number
    bytes: number
    liveBytes: number
    snapshotOnlyBytes: number
    linkedOnlyBytes: number
    orphanBytes: number
    orphanCount: number
    snapshots: number
    snapshotBytes: number
    missingFiles: number
}

export interface StorageReport {
    scannedAt: string
    snapshotRetention: number
    scanErrors: number
    totals: StorageTotals
    projects: StorageProjectSummary[]
    assets: StorageAssetSummary[]
}

export interface StorageGcResult {
    dryRun: boolean
    deep: boolean
    deleted: string[]
    unlinked: number
    bytes: number
    report: StorageReport
}

export interface SnapshotPruneResult {
    keep: number
    deletedFiles: number
    bytes: number
}
