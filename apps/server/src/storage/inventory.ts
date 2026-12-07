import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type {
    StorageAssetStatus,
    StorageAssetSummary,
    StorageGcResult,
    StorageProjectSummary,
    StorageReport,
} from '@gencanvas/shared'
import {
    deleteAssetRow,
    deleteProjectAssetLinks,
    getAtlasDocument,
    getMangaDocument,
    listAssetRows,
    listProjectAnnotations,
    listProjectAssetLinks,
    listProjects,
} from '../db/repository'
import { backupDirectory, snapshotRetention } from '../backup/snapshot'
import { AssetStore } from './assets'

const HASH = /^[0-9a-f]{64}$/
const store = new AssetStore()

function collectHashes(value: unknown, into: Set<string>): void {
    if (typeof value === 'string') {
        if (HASH.test(value)) into.add(value)
        return
    }
    if (Array.isArray(value)) {
        for (const item of value) collectHashes(item, into)
        return
    }
    if (value !== null && typeof value === 'object') {
        for (const item of Object.values(value)) collectHashes(item, into)
    }
}

interface SnapshotScan {
    refs: Set<string>
    count: number
    bytes: number
    errors: number
    byProject: Map<string, { count: number; bytes: number }>
}

function scanSnapshots(): SnapshotScan {
    const refs = new Set<string>()
    const byProject = new Map<string, { count: number; bytes: number }>()
    let count = 0
    let bytes = 0
    let errors = 0
    let projectDirs
    try {
        projectDirs = readdirSync(backupDirectory(), { withFileTypes: true })
    } catch {
        return { refs, count, bytes, errors, byProject }
    }
    for (const dir of projectDirs) {
        if (!dir.isDirectory()) continue
        const projectDir = join(backupDirectory(), dir.name)
        let files
        try {
            files = readdirSync(projectDir).filter((file) => file.endsWith('.json'))
        } catch {
            continue
        }
        for (const file of files) {
            const path = join(projectDir, file)
            try {
                const raw = readFileSync(path, 'utf8')
                const envelope = JSON.parse(raw) as {
                    project?: { id?: string }
                    document?: unknown
                    annotations?: unknown
                    assets?: { hash?: string }[]
                }
                const size = statSync(path).size
                count += 1
                bytes += size
                const projectId = envelope.project?.id
                if (projectId) {
                    const entry = byProject.get(projectId) ?? { count: 0, bytes: 0 }
                    entry.count += 1
                    entry.bytes += size
                    byProject.set(projectId, entry)
                }
                collectHashes(envelope.document, refs)
                collectHashes(envelope.annotations, refs)
                for (const asset of envelope.assets ?? []) {
                    if (typeof asset.hash === 'string' && HASH.test(asset.hash)) refs.add(asset.hash)
                }
            } catch {
                errors += 1
                // A broken snapshot is left alone; GC refuses to run while any scan is incomplete.
            }
        }
    }
    return { refs, count, bytes, errors, byProject }
}

function liveReferences(): { refs: Set<string>; errors: number } {
    const refs = new Set<string>()
    let errors = 0
    for (const project of listProjects()) {
        try {
            if (project.kind === 'atlas') {
                const { document } = getAtlasDocument(project.id)
                collectHashes(document.nodes, refs)
                collectHashes(listProjectAnnotations(project.id, true), refs)
            } else {
                collectHashes(getMangaDocument(project.id).document, refs)
            }
        } catch {
            errors += 1
            // A project that cannot be assembled is not evidence that its assets are garbage.
        }
    }
    return { refs, errors }
}

export function storageReport(): StorageReport {
    const assetRows = listAssetRows()
    const links = listProjectAssetLinks()
    const live = liveReferences()
    const snapshots = scanSnapshots()
    const projects = listProjects()
    const projectNames = new Map(projects.map((project) => [project.id, project.name]))
    const retention = snapshotRetention()

    const linksByHash = new Map<string, { projectId: string; name: string }[]>()
    const projectTotals = new Map<string, { assets: number; bytes: number }>()
    for (const link of links) {
        const list = linksByHash.get(link.hash) ?? []
        list.push({ projectId: link.projectId, name: link.name })
        linksByHash.set(link.hash, list)
        const entry = projectTotals.get(link.projectId) ?? { assets: 0, bytes: 0 }
        entry.assets += 1
        projectTotals.set(link.projectId, entry)
    }

    const assetByHash = new Map(assetRows.map((asset) => [asset.hash, asset]))
    for (const [hash, list] of linksByHash) {
        const asset = assetByHash.get(hash)
        if (!asset) continue
        for (const link of list) {
            const entry = projectTotals.get(link.projectId)!
            entry.bytes += asset.size
        }
    }

    const assets: StorageAssetSummary[] = assetRows.map((asset) => {
        const projectLinks = linksByHash.get(asset.hash) ?? []
        const isLive = live.refs.has(asset.hash)
        const isSnapshot = snapshots.refs.has(asset.hash)
        const isLinked = projectLinks.length > 0
        const status: StorageAssetStatus = isLive
            ? 'live'
            : isSnapshot
              ? 'snapshot'
              : isLinked
                ? 'linked'
                : 'orphan'
        return {
            hash: asset.hash,
            mime: asset.mime,
            size: asset.size,
            name: projectLinks[0]?.name ?? asset.hash.slice(0, 12),
            status,
            projects: projectLinks
                .map((link) => projectNames.get(link.projectId) ?? link.projectId)
                .filter((name, index, all) => all.indexOf(name) === index),
            live: isLive,
            snapshot: isSnapshot,
            linked: isLinked,
            filePresent: store.has(asset.hash),
        }
    })

    const projectSummaries: StorageProjectSummary[] = projects.map((project) => {
        const linked = projectTotals.get(project.id) ?? { assets: 0, bytes: 0 }
        const snapshot = snapshots.byProject.get(project.id) ?? { count: 0, bytes: 0 }
        return {
            id: project.id,
            name: project.name,
            kind: project.kind,
            assets: linked.assets,
            bytes: linked.bytes,
            snapshots: snapshot.count,
            snapshotBytes: snapshot.bytes,
        }
    })

    const sum = (status: StorageAssetStatus): number =>
        assets.filter((asset) => asset.status === status).reduce((total, asset) => total + asset.size, 0)

    return {
        scannedAt: new Date().toISOString(),
        snapshotRetention: retention,
        scanErrors: live.errors + snapshots.errors,
        totals: {
            assets: assets.length,
            bytes: assets.reduce((total, asset) => total + asset.size, 0),
            liveBytes: sum('live'),
            snapshotOnlyBytes: sum('snapshot'),
            linkedOnlyBytes: sum('linked'),
            orphanBytes: sum('orphan'),
            orphanCount: assets.filter((asset) => asset.status === 'orphan').length,
            snapshots: snapshots.count,
            snapshotBytes: snapshots.bytes,
            missingFiles: assets.filter((asset) => !asset.filePresent).length,
        },
        projects: projectSummaries,
        assets,
    }
}

export function collectStorageGarbage(dryRun = true, deep = false): StorageGcResult {
    const report = storageReport()
    if (report.scanErrors > 0) {
        throw new Error('storage scan is incomplete; refusing to delete assets')
    }
    const targets = report.assets.filter(
        (asset) => asset.status === 'orphan' || (deep && asset.status === 'linked'),
    )
    let unlinked = 0
    if (!dryRun) {
        for (const asset of targets) {
            if (asset.status === 'linked') unlinked += deleteProjectAssetLinks(asset.hash)
            store.remove(asset.hash)
            deleteAssetRow(asset.hash)
        }
    }
    return {
        dryRun,
        deep,
        deleted: targets.map((asset) => asset.hash),
        unlinked,
        bytes: targets.reduce((total, asset) => total + asset.size, 0),
        report: dryRun ? report : storageReport(),
    }
}
