import type { AtlasProjectRecord, ProjectKind } from './atlas/project'
import type { MangaDocument } from './manga'
import type { AtlasAsset } from './atlas/types'

/** API-facing project metadata. The graph/document is an Atlas-feature response. */
export interface ProjectBacklink {
  sourceProjectId: string
  label: string
  name: string
  kind: ProjectKind
  revision: number
}

export interface ProjectLinkSummary {
  targetProjectId: string
  label: string
  name: string
  kind: ProjectKind
  revision: number
}

export interface ProjectSummary {
  id: string
  kind: ProjectKind
  name: string
  collectionId: string | null
  revision: number
  savedAt: string
  createdAt: string
  updatedAt: string
  assetCount?: number
}

export interface CollectionSummary {
  id: string
  parentId: string | null
  name: string
  position: number
  createdAt: string
  updatedAt: string
}

export interface AtlasProjectResponse {
  document: AtlasProjectRecord
  revision: number
  annotations: AnnotationSummary[]
}

export interface ForgeModelInfo {
  title: string
  modelName: string
  filename?: string
}

export interface ForgeLoraInfo {
  name: string
  alias?: string
  path?: string
}

export interface PanelPaintLora {
  name: string
  weight: number
}

export interface PanelPaintInput {
  image: string
  mask: string
  prompt: string
  negativePrompt?: string | undefined
  width: number
  height: number
  denoisingStrength: number
  steps?: number | undefined
  cfgScale?: number | undefined
  samplerName?: string | undefined
  maskBlur?: number | undefined
  inpaintingFill?: 0 | 1 | 2 | 3 | undefined
  inpaintFullRes?: boolean | undefined
  inpaintFullResPadding?: number | undefined
  seed?: number | undefined
  modelCheckpoint?: string | undefined
  loras?: PanelPaintLora[] | undefined
}

export interface PanelPaintResponse {
  asset: { hash: string; mime: string; size: number }
}

export interface MangaProjectResponse {
  document: MangaDocument
  revision: number
}

export interface AssetInfo extends AtlasAsset {
  mime: string
  present: boolean
}

export interface UploadAssetResponse {
  asset: AtlasAsset & { mime: string }
}

export type ApiErrorCode =
  | 'NOT_FOUND'
  | 'NODE_NOT_FOUND'
  | 'ANNOTATION_EMPTY'
  | 'VALIDATION_FAILED'
  | 'PROJECT_CHANGED'
  | 'COLLECTION_NOT_EMPTY'
  | 'NAME_TAKEN'
  | 'UNSUPPORTED_ASSET'
  | 'ASSET_TOO_LARGE'
  | 'SNAPSHOT_FAILED'

export interface ApiErrorBody {
  error: ApiErrorCode
  message: string
}

export type AnnotationSubjectKind = 'artist' | 'material' | 'other'

export interface AnnotationSubject {
  kind: AnnotationSubjectKind
  name: string
  artistTag: string
  note: string
}

export interface StyleAnnotation {
  id: string
  projectId: string
  nodeId: string
  note: string
  promptExcerpt: string
  tags: string[]
  subjects: AnnotationSubject[]
  detachedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface AnnotationSummary {
  annotationId: string
  nodeId: string
  tagsCount: number
  subjectsCount: number
  updatedAt: string
}

export interface StyleTagFacet {
  tag: string
  count: number
  source: 'danbooru' | 'e621' | null
  category: number | null
}

export interface StyleSubjectFacet {
  name: string
  artistTag: string
  count: number
}

export interface StyleSearchNode {
  annotationId: string
  projectId: string
  projectName: string
  nodeId: string
  coverHash: string | null
  note: string
  promptExcerpt: string
  tags: string[]
  subjects: AnnotationSubject[]
  updatedAt: string
}

export interface StyleSearchResponse {
  counts: { nodes: number; projects: number }
  projects: { id: string; name: string; count: number }[]
  facets: { tags: StyleTagFacet[]; subjects: StyleSubjectFacet[] }
  nodes: StyleSearchNode[]
}

export interface StyleProjectCount {
  id: string
  name: string
  annotated: number
  total: number
  lastAnnotationAt: string | null
}

export interface TagSuggestion {
  name: string
  source: 'danbooru' | 'e621'
  category: number
  postCount: number
}
