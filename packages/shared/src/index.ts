/**
 * Shared domain logic for the toolbox.
 *
 * Deliberately free of DOM types and Svelte imports so the Elysia server can
 * reuse it: everything here takes bytes and returns plain data.
 */

// ---------------------------------------------------------------------------
// Metadata reading
// ---------------------------------------------------------------------------

export {
  READABLE_CONTAINERS,
  detectContainer,
  isReadableContainer,
} from './metadata/container';
export type { ContainerFormat, ReadableContainer } from './metadata/container';
export { parseImageMetadata } from './metadata/parse';
export { rawEntries } from './metadata/raw';
export type { RawEntry } from './metadata/raw';
export type {
  GenerationParams,
  MetadataStatus,
  ParsedMetadata,
} from './metadata/types';

// ---------------------------------------------------------------------------
// Batch grouping
// ---------------------------------------------------------------------------

export { buildBatches, createId } from './atlas/group';
export { hashBytes } from './atlas/hash';
export { IMAGE_EXTENSION, isImageFileName } from './atlas/image-file';
export { compareParams } from './atlas/compare';
export type { ParamsComparison } from './atlas/compare';
export { diffPromptTags, isTagDiffEmpty, splitPromptTags } from './atlas/prompt';
export type { TagDiff } from './atlas/prompt';
export {
  VOLATILE_PARAM_KEYS,
  diffParams,
  flattenParams,
  paramsFingerprint,
} from './atlas/params';
export type { FlatParam } from './atlas/params';
export type {
  AtlasAsset,
  AtlasBatch,
  AtlasImage,
  AtlasIssue,
  AtlasIssueCode,
  ParamDifference,
  SkippedFile,
} from './atlas/types';
export {
  PROJECT_FORMAT,
  PROJECT_SUFFIX,
  PROJECT_VERSION,
} from './atlas/project';
export type {
  AtlasProjectRecord,
  ProjectEdge,
  ProjectKind,
  ProjectNode,
  ProjectViewport,
} from './atlas/project';

// ---------------------------------------------------------------------------
// The project file: reading it, and where a written image goes
// ---------------------------------------------------------------------------

export { parseRecord } from './atlas/record';
export type { ProjectProblem, ProjectRead } from './atlas/record';
export { ASSETS_DIR, storedName } from './atlas/stored-name';
export { describeBytes } from './atlas/digest';
export type { BytesDigest } from './atlas/digest';

// ---------------------------------------------------------------------------
// Re-exported from the metadata library, so the app never imports it directly
// ---------------------------------------------------------------------------

export { c2paVendorLabels, softwareLabels } from '@enslo/sd-metadata';
export type {
  ComfyNodeGraph,
  GenerationSoftware,
  RawMetadata,
  SamplingSettings,
} from '@enslo/sd-metadata';

export * from './dto';

export { escapeLike, normalizeTag, normalizeTags } from './tags';

export * from './manga';

export * from './storage'
