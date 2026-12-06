CREATE TABLE `annotation_subjects` (
	`annotation_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`artist_tag` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`annotation_id`, `position`),
	FOREIGN KEY (`annotation_id`) REFERENCES `node_style_annotations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "annotation_subjects_kind_check" CHECK("annotation_subjects"."kind" in ('artist', 'material', 'other')),
	CONSTRAINT "annotation_subjects_position_check" CHECK("annotation_subjects"."position" >= 0),
	CONSTRAINT "annotation_subjects_name_check" CHECK(length(trim("annotation_subjects"."name")) > 0)
) STRICT;
--> statement-breakpoint
CREATE INDEX `annotation_subjects_artist_tag_idx` ON `annotation_subjects` (`artist_tag`);--> statement-breakpoint
CREATE TABLE `annotation_tags` (
	`annotation_id` text NOT NULL,
	`tag` text NOT NULL,
	PRIMARY KEY(`annotation_id`, `tag`),
	FOREIGN KEY (`annotation_id`) REFERENCES `node_style_annotations`(`id`) ON UPDATE no action ON DELETE cascade
) STRICT;
--> statement-breakpoint
CREATE INDEX `annotation_tags_tag_idx` ON `annotation_tags` (`tag`);--> statement-breakpoint
CREATE TABLE `assets` (
	`hash` text PRIMARY KEY NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`storage_key` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "assets_size_check" CHECK("assets"."size" >= 0),
	CONSTRAINT "assets_hash_check" CHECK(length("assets"."hash") = 64)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_storage_key_unique` ON `assets` (`storage_key`);--> statement-breakpoint
CREATE TABLE `atlas_edges` (
	`project_id` text NOT NULL,
	`edge_id` text NOT NULL,
	`source_id` text NOT NULL,
	`target_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`project_id`, `edge_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`,`source_id`) REFERENCES `atlas_nodes`(`project_id`,`node_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`,`target_id`) REFERENCES `atlas_nodes`(`project_id`,`node_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "atlas_edges_endpoints_check" CHECK("atlas_edges"."source_id" <> "atlas_edges"."target_id")
) STRICT;
--> statement-breakpoint
CREATE INDEX `atlas_edges_source_idx` ON `atlas_edges` (`project_id`,`source_id`);--> statement-breakpoint
CREATE INDEX `atlas_edges_target_idx` ON `atlas_edges` (`project_id`,`target_id`);--> statement-breakpoint
CREATE TABLE `atlas_node_images` (
	`project_id` text NOT NULL,
	`node_id` text NOT NULL,
	`hash` text NOT NULL,
	`ord` integer NOT NULL,
	PRIMARY KEY(`project_id`, `node_id`, `hash`),
	FOREIGN KEY (`project_id`,`node_id`) REFERENCES `atlas_nodes`(`project_id`,`node_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "atlas_node_images_ord_check" CHECK("atlas_node_images"."ord" >= 0)
) STRICT;
--> statement-breakpoint
CREATE TABLE `atlas_nodes` (
	`project_id` text NOT NULL,
	`node_id` text NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`pivot` integer DEFAULT false NOT NULL,
	`cover` text,
	PRIMARY KEY(`project_id`, `node_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "atlas_nodes_pivot_check" CHECK("atlas_nodes"."pivot" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE TABLE `collections` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`name` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "collections_name_check" CHECK(length(trim("collections"."name")) > 0)
) STRICT;
--> statement-breakpoint
CREATE INDEX `collections_parent_idx` ON `collections` (`parent_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `collections_sibling_name_uq` ON `collections` (coalesce(parent_id, ''), lower(name));--> statement-breakpoint
CREATE TABLE `node_style_annotations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`node_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`prompt_excerpt` text DEFAULT '' NOT NULL,
	`detached_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "node_style_annotations_node_check" CHECK(length(trim("node_style_annotations"."node_id")) > 0)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `node_style_annotations_project_node_uq` ON `node_style_annotations` (`project_id`,`node_id`);--> statement-breakpoint
CREATE INDEX `node_style_annotations_project_idx` ON `node_style_annotations` (`project_id`);--> statement-breakpoint
CREATE TABLE `project_assets` (
	`project_id` text NOT NULL,
	`hash` text NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`mtime` integer NOT NULL,
	PRIMARY KEY(`project_id`, `hash`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "project_assets_size_check" CHECK("project_assets"."size" >= 0)
) STRICT;
--> statement-breakpoint
CREATE INDEX `project_assets_hash_idx` ON `project_assets` (`hash`);--> statement-breakpoint
CREATE TABLE `project_links` (
	`source_id` text NOT NULL,
	`target_id` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`source_id`, `target_id`),
	FOREIGN KEY (`source_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "project_links_endpoints_check" CHECK("project_links"."source_id" <> "project_links"."target_id")
) STRICT;
--> statement-breakpoint
CREATE INDEX `project_links_target_idx` ON `project_links` (`target_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_id` text,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`viewport_x` real DEFAULT 0 NOT NULL,
	`viewport_y` real DEFAULT 0 NOT NULL,
	`viewport_zoom` real DEFAULT 1 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`saved_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "projects_kind_check" CHECK("projects"."kind" in ('atlas', 'manga')),
	CONSTRAINT "projects_name_check" CHECK(length(trim("projects"."name")) > 0),
	CONSTRAINT "projects_revision_check" CHECK("projects"."revision" > 0)
) STRICT;
--> statement-breakpoint
CREATE INDEX `projects_collection_idx` ON `projects` (`collection_id`);--> statement-breakpoint
CREATE INDEX `projects_kind_deleted_idx` ON `projects` (`kind`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `tag_aliases` (
	`alias` text PRIMARY KEY NOT NULL,
	`tag` text NOT NULL,
	`import_id` text,
	FOREIGN KEY (`tag`) REFERENCES `vocabulary_tags`(`name`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`import_id`) REFERENCES `vocabulary_imports`(`id`) ON UPDATE no action ON DELETE set null
) STRICT;
--> statement-breakpoint
CREATE INDEX `tag_aliases_tag_idx` ON `tag_aliases` (`tag`);--> statement-breakpoint
CREATE TABLE `vocabulary_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`source_url` text NOT NULL,
	`file` text NOT NULL,
	`commit_sha` text,
	`license` text NOT NULL,
	`imported_at` integer NOT NULL,
	`tag_count` integer DEFAULT 0 NOT NULL,
	`alias_count` integer DEFAULT 0 NOT NULL,
	`danbooru_count` integer DEFAULT 0 NOT NULL,
	`e621_count` integer DEFAULT 0 NOT NULL
) STRICT;
--> statement-breakpoint
CREATE TABLE `vocabulary_tags` (
	`name` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`category` integer NOT NULL,
	`post_count` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`import_id` text,
	FOREIGN KEY (`import_id`) REFERENCES `vocabulary_imports`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "vocabulary_tags_source_check" CHECK("vocabulary_tags"."source" in ('danbooru', 'e621')),
	CONSTRAINT "vocabulary_tags_active_check" CHECK("vocabulary_tags"."active" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE INDEX `vocabulary_tags_source_category_idx` ON `vocabulary_tags` (`source`,`category`);--> statement-breakpoint
CREATE INDEX `vocabulary_tags_post_count_idx` ON `vocabulary_tags` (`post_count`);