import { treaty } from '@elysiajs/eden'
import type { App } from '@gencanvas/server'
import type {
  AnnotationSubject,
  ApiErrorBody,
  AtlasProjectRecord,
  AtlasProjectResponse,
  CollectionSummary,
  ForgeLoraInfo,
  ForgeModelInfo,
  MangaDocument,
  MangaProjectResponse,
  PanelPaintInput,
  PanelPaintResponse,
  ProjectBacklink,
  ProjectLinkSummary,
  ProjectKind,
  ProjectSummary,
  StyleAnnotation,
  StyleProjectCount,
  StyleSearchResponse,
  TagSuggestion,
  SnapshotPruneResult,
  StorageGcResult,
  StorageReport,
  UploadAssetResponse,
} from '@gencanvas/shared'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function fail(status: number, error: unknown): never {
  // Eden wraps a non-2xx body in its error class as `.value`. Reading the wrapper itself would
  // turn every API error into `HTTP_ERROR: [object Object]`.
  const value = (error as { value?: unknown } | undefined)?.value
  const body = (value ?? error) as Partial<ApiErrorBody> | string | undefined
  const parsed = typeof body === 'string' ? undefined : body
  const message =
    typeof parsed?.message === 'string'
      ? parsed.message
      : typeof body === 'string'
        ? body
        : `request failed with ${status}`
  throw new ApiError(
    status,
    typeof parsed?.error === 'string' ? parsed.error : 'HTTP_ERROR',
    message,
  )
}

export interface ApiClient {
  health(): Promise<{ ok: boolean }>
  listProjects(kind?: ProjectKind): Promise<ProjectSummary[]>
  getProject(id: string): Promise<ProjectSummary>
  createProject(input: {
    kind: ProjectKind
    name: string
    collectionId?: string | null
  }): Promise<ProjectSummary>
  updateProject(
    id: string,
    patch: { name?: string; collectionId?: string | null },
  ): Promise<ProjectSummary>
  deleteProject(id: string): Promise<{ ok: boolean }>
  getProjectLinks(id: string): Promise<ProjectLinkSummary[]>
  getProjectBacklinks(id: string): Promise<ProjectBacklink[]>
  saveProjectLinks(
    id: string,
    links: { targetProjectId: string; label?: string }[],
  ): Promise<ProjectLinkSummary[]>
  listCollections(): Promise<CollectionSummary[]>
  getAtlasProject(id: string): Promise<AtlasProjectResponse>
  getMangaProject(id: string): Promise<MangaProjectResponse>
  saveMangaProject(
    id: string,
    document: MangaDocument,
    revision: number,
    options?: { autosave?: boolean },
  ): Promise<MangaProjectResponse>
  paintPanel(
    projectId: string,
    panelId: string,
    input: PanelPaintInput,
  ): Promise<PanelPaintResponse>
  listForgeModels(): Promise<ForgeModelInfo[]>
  listForgeLoras(): Promise<ForgeLoraInfo[]>
  saveAtlasProject(
    id: string,
    document: AtlasProjectRecord,
    revision: number,
  ): Promise<AtlasProjectResponse>
  uploadAsset(id: string, file: File): Promise<UploadAssetResponse>
  getAnnotations(projectId: string): Promise<StyleAnnotation[]>
  getDetachedAnnotations(projectId: string): Promise<StyleAnnotation[]>
  getAnnotation(projectId: string, nodeId: string): Promise<StyleAnnotation>
  saveAnnotation(
    projectId: string,
    nodeId: string,
    input: {
      note?: string
      promptExcerpt?: string
      tags?: string[]
      subjects?: AnnotationSubject[]
    },
  ): Promise<StyleAnnotation>
  deleteAnnotation(projectId: string, nodeId: string): Promise<{ ok: boolean }>
  restoreAnnotation(projectId: string, nodeId: string, targetNodeId: string): Promise<StyleAnnotation>
  searchStyles(params: {
    q?: string
    tags?: string[]
    projectId?: string
    collectionId?: string
    limit?: number
    offset?: number
  }): Promise<StyleSearchResponse>
  styleProjects(): Promise<StyleProjectCount[]>
  searchTags(params: {
    q?: string
    source?: 'danbooru' | 'e621'
    category?: number
    limit?: number
  }): Promise<TagSuggestion[]>
  assetUrl(hash: string): string
  exportUrl(projectId: string): string
  storage(): Promise<StorageReport>
  gcStorage(dryRun?: boolean, deep?: boolean): Promise<StorageGcResult>
  pruneSnapshots(keep?: number): Promise<SnapshotPruneResult>
}

/**
 * Eden is the typed contract. The app addresses `/api/...` through Vite's same-origin proxy;
 * a test can pass an absolute base URL.
 */
export function createClient(baseUrl = ''): ApiClient {
  const resolved =
    baseUrl ||
    (typeof location === 'undefined' ? 'http://127.0.0.1:3000' : location.origin)
  const api = treaty<App>(resolved)

  return {
    async health() {
      const { data, error, status } = await api.api.health.get()
      if (error) fail(status, error)
      return data as { ok: boolean }
    },

    async listProjects(kind) {
      const { data, error, status } = await api.api.projects.get({
        query: kind === undefined ? {} : { kind },
      })
      if (error) fail(status, error)
      return data as ProjectSummary[]
    },

    async getProject(id) {
      const { data, error, status } = await api.api.projects({ id }).get()
      if (error) fail(status, error)
      return data as ProjectSummary
    },

    async createProject(input) {
      const { data, error, status } = await api.api.projects.post(input)
      if (error) fail(status, error)
      return data as ProjectSummary
    },

    async updateProject(id, patch) {
      const { data, error, status } = await api.api.projects({ id }).patch(patch)
      if (error) fail(status, error)
      return data as ProjectSummary
    },

    async deleteProject(id) {
      const { data, error, status } = await api.api.projects({ id }).delete()
      if (error) fail(status, error)
      return data as { ok: boolean }
    },

    async listCollections() {
      const { data, error, status } = await api.api.collections.get()
      if (error) fail(status, error)
      return data as CollectionSummary[]
    },

    async getProjectLinks(id) {
      const { data, error, status } = await api.api.projects({ id }).links.get()
      if (error) fail(status, error)
      return data as ProjectLinkSummary[]
    },

    async getProjectBacklinks(id) {
      const { data, error, status } = await api.api.projects({ id }).backlinks.get()
      if (error) fail(status, error)
      return data as ProjectBacklink[]
    },

    async saveProjectLinks(id, links) {
      const { data, error, status } = await api.api.projects({ id }).links.put({
        links: links.map((link) => ({
          targetProjectId: link.targetProjectId,
          ...(link.label === undefined ? {} : { label: link.label }),
        })),
      })
      if (error) fail(status, error)
      return data as ProjectLinkSummary[]
    },

    async getAtlasProject(id) {
      const { data, error, status } = await api.api.atlas.projects({ id }).get()
      if (error) fail(status, error)
      return data as AtlasProjectResponse
    },

    async paintPanel(projectId, panelId, input) {
      const body = {
        image: input.image,
        mask: input.mask,
        prompt: input.prompt,
        width: input.width,
        height: input.height,
        denoisingStrength: input.denoisingStrength,
        ...(input.negativePrompt === undefined ? {} : { negativePrompt: input.negativePrompt }),
        ...(input.steps === undefined ? {} : { steps: input.steps }),
        ...(input.cfgScale === undefined ? {} : { cfgScale: input.cfgScale }),
        ...(input.samplerName === undefined ? {} : { samplerName: input.samplerName }),
        ...(input.maskBlur === undefined ? {} : { maskBlur: input.maskBlur }),
        ...(input.inpaintingFill === undefined ? {} : { inpaintingFill: input.inpaintingFill }),
        ...(input.inpaintFullRes === undefined ? {} : { inpaintFullRes: input.inpaintFullRes }),
        ...(input.inpaintFullResPadding === undefined
          ? {}
          : { inpaintFullResPadding: input.inpaintFullResPadding }),
        ...(input.seed === undefined ? {} : { seed: input.seed }),
        ...(input.modelCheckpoint === undefined
          ? {}
          : { modelCheckpoint: input.modelCheckpoint }),
        ...(input.loras === undefined ? {} : { loras: input.loras }),
      }
      const { data, error, status } = await api.api.manga
        .projects({ id: projectId })
        .panels({ panelId })
        .paint.post(body)
      if (error) fail(status, error)
      return data as PanelPaintResponse
    },

    async getMangaProject(id) {
      const { data, error, status } = await api.api.manga.projects({ id }).get()
      if (error) fail(status, error)
      return data as MangaProjectResponse
    },

    async saveMangaProject(id, document, revision, options) {
      const { data, error, status } = await api.api.manga
        .projects({ id })
        .put({
          document,
          revision,
          ...(options?.autosave === undefined ? {} : { autosave: options.autosave }),
        })
      if (error) fail(status, error)
      return data as MangaProjectResponse
    },

    async listForgeModels() {
      const { data, error, status } = await api.api.manga.forge.models.get()
      if (error) fail(status, error)
      return data as ForgeModelInfo[]
    },

    async listForgeLoras() {
      const { data, error, status } = await api.api.manga.forge.loras.get()
      if (error) fail(status, error)
      return data as ForgeLoraInfo[]
    },

    async saveAtlasProject(id, document, revision) {
      const { data, error, status } = await api.api.atlas
        .projects({ id })
        .put({ document, revision })
      if (error) fail(status, error)
      return data as AtlasProjectResponse
    },

    async uploadAsset(id, file) {
      const { data, error, status } = await api.api.projects({ id }).assets.post({
        file,
      })
      if (error) fail(status, error)
      return data as UploadAssetResponse
    },

    async getAnnotations(projectId) {
      const { data, error, status } = await api.api.atlas
        .projects({ id: projectId })
        .annotations.get()
      if (error) fail(status, error)
      return data as StyleAnnotation[]
    },

    async getDetachedAnnotations(projectId) {
      const { data, error, status } = await api.api.atlas
        .projects({ id: projectId })
        .annotations.detached.get()
      if (error) fail(status, error)
      return data as StyleAnnotation[]
    },

    async getAnnotation(projectId, nodeId) {
      const { data, error, status } = await api.api.atlas
        .projects({ id: projectId })
        .nodes({ nodeId })
        .annotation.get()
      if (error) fail(status, error)
      return data as StyleAnnotation
    },

    async saveAnnotation(projectId, nodeId, input) {
      const { data, error, status } = await api.api.atlas
        .projects({ id: projectId })
        .nodes({ nodeId })
        .annotation.put(input)
      if (error) fail(status, error)
      return data as StyleAnnotation
    },

    async restoreAnnotation(projectId, nodeId, targetNodeId) {
      const { data, error, status } = await api.api.atlas
        .projects({ id: projectId })
        .annotations({ nodeId })
        .restore.post({ targetNodeId })
      if (error) fail(status, error)
      return data as StyleAnnotation
    },

    async deleteAnnotation(projectId, nodeId) {
      const { data, error, status } = await api.api.atlas
        .projects({ id: projectId })
        .nodes({ nodeId })
        .annotation.delete()
      if (error) fail(status, error)
      return data as { ok: boolean }
    },

    async searchStyles(params) {
      const { data, error, status } = await api.api.styles.search.get({
        query: {
          ...(params.q === undefined ? {} : { q: params.q }),
          ...(params.tags === undefined ? {} : { tags: params.tags.join(',') }),
          ...(params.projectId === undefined ? {} : { projectId: params.projectId }),
          ...(params.collectionId === undefined ? {} : { collectionId: params.collectionId }),
          ...(params.limit === undefined ? {} : { limit: String(params.limit) }),
          ...(params.offset === undefined ? {} : { offset: String(params.offset) }),
        },
      })
      if (error) fail(status, error)
      return data as StyleSearchResponse
    },

    async styleProjects() {
      const { data, error, status } = await api.api.styles.projects.get()
      if (error) fail(status, error)
      return data as StyleProjectCount[]
    },

    async searchTags(params) {
      const { data, error, status } = await api.api.tags.get({
        query: {
          ...(params.q === undefined ? {} : { q: params.q }),
          ...(params.source === undefined ? {} : { source: params.source }),
          ...(params.category === undefined ? {} : { category: String(params.category) }),
          ...(params.limit === undefined ? {} : { limit: String(params.limit) }),
        },
      })
      if (error) fail(status, error)
      return data as TagSuggestion[]
    },

    assetUrl(hash) {
      return `/api/assets/${encodeURIComponent(hash)}`
    },

    exportUrl(projectId) {
      return `/api/atlas/projects/${encodeURIComponent(projectId)}/export`
    },

    async storage() {
      const { data, error, status } = await api.api.storage.get()
      if (error) fail(status, error)
      return data as StorageReport
    },

    async gcStorage(dryRun = true, deep = false) {
      const { data, error, status } = await api.api.storage.gc.post({ dryRun, deep })
      if (error) fail(status, error)
      return data as StorageGcResult
    },

    async pruneSnapshots(keep?: number) {
      const { data, error, status } = await api.api.storage.snapshots.prune.post(
        keep === undefined ? {} : { keep },
      )
      if (error) fail(status, error)
      return data as SnapshotPruneResult
    },
  }
}
