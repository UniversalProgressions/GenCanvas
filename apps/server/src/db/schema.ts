import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/**
 * SQLite schema for Phase 1a.
 *
 * The Atlas graph is relational: no project `document` column. `.atlas.json` is assembled by
 * the repository on read/export and parsed on save/import. Tables are `STRICT` in the generated
 * migration; Drizzle's schema is the type/query source of truth.
 *
 * All ids are application-generated UUID text. Timestamps are Unix milliseconds.
 */

const now = () => new Date()

export const collections = sqliteTable(
  'collections',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id'),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      columns: [table.parentId],
      foreignColumns: [table.id],
      name: 'collections_parent_fk',
    }).onDelete('restrict'),
    index('collections_parent_idx').on(table.parentId),
    // Drizzle Kit renders this expression index with broken quoting; the correct DDL is
    // hand-written in drizzle/0000_*.sql. Keep the schema declaration for type/docs, review any
    // generated index change by hand.
    uniqueIndex('collections_sibling_name_uq').on(
      sql.raw("coalesce(parent_id, '')"),
      sql.raw('lower(name)'),
    ),
    check('collections_name_check', sql`length(trim(${table.name})) > 0`),
  ],
)

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    collectionId: text('collection_id'),
    kind: text('kind', { enum: ['atlas', 'manga'] }).notNull(),
    name: text('name').notNull(),
    viewportX: real('viewport_x').notNull().default(0),
    viewportY: real('viewport_y').notNull().default(0),
    viewportZoom: real('viewport_zoom').notNull().default(1),
    revision: integer('revision').notNull().default(1),
    savedAt: integer('saved_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    foreignKey({
      columns: [table.collectionId],
      foreignColumns: [collections.id],
      name: 'projects_collection_fk',
    }).onDelete('restrict'),
    index('projects_collection_idx').on(table.collectionId),
    index('projects_kind_deleted_idx').on(table.kind, table.deletedAt),
    check('projects_kind_check', sql`${table.kind} in ('atlas', 'manga')`),
    check('projects_name_check', sql`length(trim(${table.name})) > 0`),
    check('projects_revision_check', sql`${table.revision} > 0`),
  ],
)

export const atlasNodes = sqliteTable(
  'atlas_nodes',
  {
    projectId: text('project_id').notNull(),
    nodeId: text('node_id').notNull(),
    x: real('x').notNull(),
    y: real('y').notNull(),
    note: text('note').notNull().default(''),
    pivot: integer('pivot', { mode: 'boolean' }).notNull().default(false),
    cover: text('cover'),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.nodeId], name: 'atlas_nodes_pk' }),
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: 'atlas_nodes_project_fk',
    }).onDelete('cascade'),
    check('atlas_nodes_pivot_check', sql`${table.pivot} in (0, 1)`),
  ],
)

export const atlasNodeImages = sqliteTable(
  'atlas_node_images',
  {
    projectId: text('project_id').notNull(),
    nodeId: text('node_id').notNull(),
    hash: text('hash').notNull(),
    ord: integer('ord').notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.projectId, table.nodeId, table.hash],
      name: 'atlas_node_images_pk',
    }),
    foreignKey({
      columns: [table.projectId, table.nodeId],
      foreignColumns: [atlasNodes.projectId, atlasNodes.nodeId],
      name: 'atlas_node_images_node_fk',
    }).onDelete('cascade'),
    check('atlas_node_images_ord_check', sql`${table.ord} >= 0`),
  ],
)

export const atlasEdges = sqliteTable(
  'atlas_edges',
  {
    projectId: text('project_id').notNull(),
    edgeId: text('edge_id').notNull(),
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
    note: text('note').notNull().default(''),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.edgeId], name: 'atlas_edges_pk' }),
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: 'atlas_edges_project_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.projectId, table.sourceId],
      foreignColumns: [atlasNodes.projectId, atlasNodes.nodeId],
      name: 'atlas_edges_source_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.projectId, table.targetId],
      foreignColumns: [atlasNodes.projectId, atlasNodes.nodeId],
      name: 'atlas_edges_target_fk',
    }).onDelete('cascade'),
    index('atlas_edges_source_idx').on(table.projectId, table.sourceId),
    index('atlas_edges_target_idx').on(table.projectId, table.targetId),
    check('atlas_edges_endpoints_check', sql`${table.sourceId} <> ${table.targetId}`),
  ],
)

export const mangaPages = sqliteTable(
  'manga_pages',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    position: integer('position').notNull(),
    width: real('width').notNull(),
    height: real('height').notNull(),
    background: text('background').notNull().default('#ffffff'),
    dpi: real('dpi').notNull().default(300),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: 'manga_pages_project_fk',
    }).onDelete('cascade'),
    uniqueIndex('manga_pages_project_position_uq').on(table.projectId, table.position),
    index('manga_pages_project_idx').on(table.projectId),
    check('manga_pages_position_check', sql`${table.position} >= 0`),
    check('manga_pages_size_check', sql`${table.width} > 0 and ${table.height} > 0`),
  ],
)

export const mangaPanels = sqliteTable(
  'manga_panels',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id').notNull(),
    position: integer('position').notNull(),
    x: real('x').notNull(),
    y: real('y').notNull(),
    width: real('width').notNull(),
    height: real('height').notNull(),
    imageHash: text('image_hash'),
    imageX: real('image_x').notNull().default(0),
    imageY: real('image_y').notNull().default(0),
    imageScale: real('image_scale').notNull().default(1),
    imageRotation: real('image_rotation').notNull().default(0),
    imageFlipX: integer('image_flip_x', { mode: 'boolean' }).notNull().default(false),
    imageFlipY: integer('image_flip_y', { mode: 'boolean' }).notNull().default(false),
    imageCropX: real('image_crop_x').notNull().default(0),
    imageCropY: real('image_crop_y').notNull().default(0),
    imageCropWidth: real('image_crop_width').notNull().default(1),
    imageCropHeight: real('image_crop_height').notNull().default(1),
    imageFilter: text('image_filter').notNull().default('none'),
    /** Optional panel-local outline JSON; null means the panel is its rectangle. */
    panelPoints: text('panel_points'),
    /** Optional shared knife-split metadata JSON; null means this panel is unlinked. */
    panelSplit: text('panel_split'),
    /** Optional paint/model raster dimensions; null means use the panel layout box. */
    rasterWidth: integer('raster_width'),
    rasterHeight: integer('raster_height'),
    /** How mismatched raster aspect is fitted; null means contain. */
    rasterFit: text('raster_fit'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      columns: [table.pageId],
      foreignColumns: [mangaPages.id],
      name: 'manga_panels_page_fk',
    }).onDelete('cascade'),
    uniqueIndex('manga_panels_page_position_uq').on(table.pageId, table.position),
    index('manga_panels_page_idx').on(table.pageId),
    check('manga_panels_position_check', sql`${table.position} >= 0`),
    check(
      'manga_panels_geometry_check',
      sql`${table.width} > 0 and ${table.height} > 0 and ${table.imageScale} > 0`,
    ),
  ],
)

export const mangaPanelLayers = sqliteTable(
  'manga_panel_layers',
  {
    id: text('id').primaryKey(),
    panelId: text('panel_id').notNull(),
    position: integer('position').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    visible: integer('visible', { mode: 'boolean' }).notNull().default(true),
    locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
    includeInModel: integer('include_in_model', { mode: 'boolean' })
      .notNull()
      .default(true),
    opacity: real('opacity').notNull().default(1),
    blendMode: text('blend_mode').notNull().default('source-over'),
    groupId: text('group_id'),
    assetHash: text('asset_hash'),
    maskHash: text('mask_hash'),
    maskFeather: real('mask_feather').notNull().default(0),
    x: real('x').notNull().default(0),
    y: real('y').notNull().default(0),
    width: real('width').notNull().default(1),
    height: real('height').notNull().default(1),
    content: text('content'),
    fontHash: text('font_hash'),
    fontSubsetHash: text('font_subset_hash'),
    fontName: text('font_name'),
    fontFamily: text('font_family'),
    fontSize: real('font_size'),
    fontWeight: integer('font_weight'),
    lineHeight: real('line_height'),
    letterSpacing: real('letter_spacing'),
    autoFit: integer('auto_fit', { mode: 'boolean' }).notNull().default(false),
    minFontSize: real('min_font_size').notNull().default(8),
    color: text('color'),
    align: text('align'),
    writingMode: text('writing_mode').notNull().default('horizontal'),
    bubbleStyle: text('bubble_style').notNull().default('rounded'),
    tailStyle: text('tail_style').notNull().default('triangle'),
    bubblePoints: text('bubble_points'),
    background: text('background'),
    borderColor: text('border_color'),
    borderWidth: real('border_width'),
    cornerRadius: real('corner_radius'),
    strokeColor: text('stroke_color'),
    strokeWidth: real('stroke_width'),
    shadowColor: text('shadow_color'),
    shadowBlur: real('shadow_blur').notNull().default(0),
    shadowOffsetX: real('shadow_offset_x').notNull().default(0),
    shadowOffsetY: real('shadow_offset_y').notNull().default(0),
    textDecor: text('text_decor'),
    tailX: real('tail_x'),
    tailY: real('tail_y'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      columns: [table.panelId],
      foreignColumns: [mangaPanels.id],
      name: 'manga_panel_layers_panel_fk',
    }).onDelete('cascade'),
    uniqueIndex('manga_panel_layers_panel_position_uq').on(table.panelId, table.position),
    index('manga_panel_layers_panel_idx').on(table.panelId),
    check('manga_panel_layers_position_check', sql`${table.position} >= 0`),
    check(
      'manga_panel_layers_kind_check',
      sql`${table.kind} in ('paint', 'model', 'text', 'bubble', 'reference', 'group')`,
    ),
    check(
      'manga_panel_layers_geometry_check',
      sql`${table.width} > 0 and ${table.height} > 0 and ${table.opacity} >= 0 and ${table.opacity} <= 1`,
    ),
  ],
)

export const assets = sqliteTable(
  'assets',
  {
    hash: text('hash').primaryKey(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    check('assets_size_check', sql`${table.size} >= 0`),
    check('assets_hash_check', sql`length(${table.hash}) = 64`),
  ],
)

export const projectAssets = sqliteTable(
  'project_assets',
  {
    projectId: text('project_id').notNull(),
    hash: text('hash').notNull(),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    mtime: integer('mtime').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.hash], name: 'project_assets_pk' }),
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: 'project_assets_project_fk',
    }).onDelete('cascade'),
    index('project_assets_hash_idx').on(table.hash),
    check('project_assets_size_check', sql`${table.size} >= 0`),
  ],
)

export const nodeStyleAnnotations = sqliteTable(
  'node_style_annotations',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    nodeId: text('node_id').notNull(),
    note: text('note').notNull().default(''),
    promptExcerpt: text('prompt_excerpt').notNull().default(''),
    detachedAt: integer('detached_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: 'node_style_annotations_project_fk',
    }).onDelete('cascade'),
    uniqueIndex('node_style_annotations_project_node_uq').on(table.projectId, table.nodeId),
    index('node_style_annotations_project_idx').on(table.projectId),
    check('node_style_annotations_node_check', sql`length(trim(${table.nodeId})) > 0`),
  ],
)

export const annotationTags = sqliteTable(
  'annotation_tags',
  {
    annotationId: text('annotation_id').notNull(),
    tag: text('tag').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.annotationId, table.tag], name: 'annotation_tags_pk' }),
    foreignKey({
      columns: [table.annotationId],
      foreignColumns: [nodeStyleAnnotations.id],
      name: 'annotation_tags_annotation_fk',
    }).onDelete('cascade'),
    index('annotation_tags_tag_idx').on(table.tag),
  ],
)

export const annotationSubjects = sqliteTable(
  'annotation_subjects',
  {
    annotationId: text('annotation_id').notNull(),
    position: integer('position').notNull(),
    kind: text('kind', { enum: ['artist', 'material', 'other'] }).notNull(),
    name: text('name').notNull(),
    artistTag: text('artist_tag').notNull().default(''),
    note: text('note').notNull().default(''),
  },
  (table) => [
    primaryKey({
      columns: [table.annotationId, table.position],
      name: 'annotation_subjects_pk',
    }),
    foreignKey({
      columns: [table.annotationId],
      foreignColumns: [nodeStyleAnnotations.id],
      name: 'annotation_subjects_annotation_fk',
    }).onDelete('cascade'),
    index('annotation_subjects_artist_tag_idx').on(table.artistTag),
    check('annotation_subjects_kind_check', sql`${table.kind} in ('artist', 'material', 'other')`),
    check('annotation_subjects_position_check', sql`${table.position} >= 0`),
    check('annotation_subjects_name_check', sql`length(trim(${table.name})) > 0`),
  ],
)

export const projectLinks = sqliteTable(
  'project_links',
  {
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
    label: text('label').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (table) => [
    primaryKey({ columns: [table.sourceId, table.targetId], name: 'project_links_pk' }),
    foreignKey({
      columns: [table.sourceId],
      foreignColumns: [projects.id],
      name: 'project_links_source_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.targetId],
      foreignColumns: [projects.id],
      name: 'project_links_target_fk',
    }).onDelete('cascade'),
    index('project_links_target_idx').on(table.targetId),
    check('project_links_endpoints_check', sql`${table.sourceId} <> ${table.targetId}`),
  ],
)

export const vocabularyImports = sqliteTable('vocabulary_imports', {
  id: text('id').primaryKey(),
  sourceUrl: text('source_url').notNull(),
  file: text('file').notNull(),
  commitSha: text('commit_sha'),
  license: text('license').notNull(),
  importedAt: integer('imported_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  tagCount: integer('tag_count').notNull().default(0),
  aliasCount: integer('alias_count').notNull().default(0),
  danbooruCount: integer('danbooru_count').notNull().default(0),
  e621Count: integer('e621_count').notNull().default(0),
})

export const vocabularyTags = sqliteTable(
  'vocabulary_tags',
  {
    name: text('name').primaryKey(),
    source: text('source', { enum: ['danbooru', 'e621'] }).notNull(),
    category: integer('category').notNull(),
    postCount: integer('post_count').notNull().default(0),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    importId: text('import_id'),
  },
  (table) => [
    foreignKey({
      columns: [table.importId],
      foreignColumns: [vocabularyImports.id],
      name: 'vocabulary_tags_import_fk',
    }).onDelete('set null'),
    index('vocabulary_tags_source_category_idx').on(table.source, table.category),
    index('vocabulary_tags_post_count_idx').on(table.postCount),
    check('vocabulary_tags_source_check', sql`${table.source} in ('danbooru', 'e621')`),
    check('vocabulary_tags_active_check', sql`${table.active} in (0, 1)`),
  ],
)

export const tagAliases = sqliteTable(
  'tag_aliases',
  {
    alias: text('alias').primaryKey(),
    tag: text('tag').notNull(),
    importId: text('import_id'),
  },
  (table) => [
    foreignKey({
      columns: [table.tag],
      foreignColumns: [vocabularyTags.name],
      name: 'tag_aliases_tag_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.importId],
      foreignColumns: [vocabularyImports.id],
      name: 'tag_aliases_import_fk',
    }).onDelete('set null'),
    index('tag_aliases_tag_idx').on(table.tag),
  ],
)

export const schema = {
  collections,
  projects,
  atlasNodes,
  atlasNodeImages,
  atlasEdges,
  mangaPages,
  mangaPanels,
  mangaPanelLayers,
  assets,
  projectAssets,
  nodeStyleAnnotations,
  annotationTags,
  annotationSubjects,
  projectLinks,
  vocabularyImports,
  vocabularyTags,
  tagAliases,
}

export type ProjectKind = 'atlas' | 'manga'
export type CollectionRow = typeof collections.$inferSelect
export type ProjectRow = typeof projects.$inferSelect
export type AtlasNodeRow = typeof atlasNodes.$inferSelect
export type AtlasNodeImageRow = typeof atlasNodeImages.$inferSelect
export type AtlasEdgeRow = typeof atlasEdges.$inferSelect
export type MangaPageRow = typeof mangaPages.$inferSelect
export type MangaPanelRow = typeof mangaPanels.$inferSelect
export type MangaPanelLayerRow = typeof mangaPanelLayers.$inferSelect
export type AssetRow = typeof assets.$inferSelect
export type ProjectAssetRow = typeof projectAssets.$inferSelect
export type VocabularyTagRow = typeof vocabularyTags.$inferSelect
