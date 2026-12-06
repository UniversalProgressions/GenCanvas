import {
  describeBytes,
  storedName,
  type AnnotationSummary,
  type AtlasAsset,
  type AtlasProjectRecord,
} from '@sdtoolbox/shared'
import type { ApiClient } from '@sdtoolbox/web-common'
import type { AssetReport } from './asset-report'
import {
  graphFromProject,
  pendingUploads,
  recordFromGraph,
} from './project'
import type { AtlasEdge, AtlasNode } from './canvas/types'

export interface OpenedAtlasProject {
  record: AtlasProjectRecord
  revision: number
  annotations: AnnotationSummary[]
  nodes: AtlasNode[]
  edges: AtlasEdge[]
}

/** The API omits `assets[].path`; the client adds a relative marker so pendingUploads skips stored files. */
export function withAssetPaths(record: AtlasProjectRecord): AtlasProjectRecord {
  return {
    ...record,
    assets: record.assets.map((asset) => ({
      ...asset,
      path: asset.path ?? `assets/${storedName(asset.name, asset.hash)}`,
    })),
  }
}

async function reportFor(
  api: ApiClient,
  asset: AtlasAsset,
): Promise<AssetReport> {
  let response: Response
  try {
    response = await fetch(api.assetUrl(asset.hash))
  } catch (error) {
    return { hash: asset.hash, state: 'missing', note: String(error) }
  }
  if (response.status === 404) {
    return { hash: asset.hash, state: 'missing' }
  }
  if (!response.ok) {
    throw new Error(`asset ${asset.hash}: ${response.status} ${response.statusText}`)
  }

  const bytes = new Uint8Array(await response.arrayBuffer())
  const digest = await describeBytes(bytes)
  const mtime = asset.mtime ?? Date.now()
  const file = new File([bytes], asset.name, {
    type: response.headers.get('content-type') ?? '',
    lastModified: mtime,
  })

  return {
    hash: asset.hash,
    state: digest.hash === asset.hash ? 'unchanged' : 'changed',
    digest: { ...digest, size: bytes.byteLength, mtime },
    file,
  }
}

export async function openAtlasProject(
  api: ApiClient,
  id: string,
): Promise<OpenedAtlasProject> {
  const response = await api.getAtlasProject(id)
  const record = withAssetPaths(response.document)
  const reports = await Promise.all(record.assets.map((asset) => reportFor(api, asset)))
  const graph = graphFromProject(record, reports)

  return {
    record,
    revision: response.revision,
    annotations: response.annotations,
    nodes: graph.nodes,
    edges: graph.edges,
  }
}

export interface SavedAtlasProject extends OpenedAtlasProject {
  uploaded: Map<string, AtlasAsset>
}

export async function saveAtlasProject(
  api: ApiClient,
  id: string,
  base: AtlasProjectRecord,
  graph: { nodes: AtlasNode[]; edges: AtlasEdge[]; viewport: AtlasProjectRecord['viewport'] },
  revision: number,
): Promise<SavedAtlasProject> {
  const pending = pendingUploads(graph.nodes)
  const uploaded = new Map<string, AtlasAsset>()

  for (const upload of pending) {
    const response = await api.uploadAsset(id, upload.file)
    const asset = response.asset
    uploaded.set(asset.hash, {
      hash: asset.hash,
      name: asset.name,
      size: asset.size,
      mtime: asset.mtime,
    })
  }

  // The upload gives the bytes a home; reflect that on the live image too, or the
  // next save would upload them again.
  for (const node of graph.nodes) {
    for (const image of node.data.batch.images) {
      const asset = uploaded.get(image.asset.hash)
      if (!asset) continue
      image.asset = {
        ...image.asset,
        path: `assets/${storedName(asset.name, asset.hash)}`,
        size: asset.size,
        mtime: asset.mtime,
      }
    }
  }

  const next = recordFromGraph(base, graph)
  for (const asset of next.assets) {
    const uploadedAsset = uploaded.get(asset.hash)
    if (uploadedAsset) {
      asset.path = `assets/${storedName(uploadedAsset.name, uploadedAsset.hash)}`
      asset.size = uploadedAsset.size
      asset.mtime = uploadedAsset.mtime
    }
  }

  const response = await api.saveAtlasProject(id, next, revision)
  const saved = withAssetPaths(response.document)

  return {
    record: saved,
    revision: response.revision,
    annotations: response.annotations,
    nodes: graph.nodes,
    edges: graph.edges,
    uploaded,
  }
}
