PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_manga_panel_layers` (
	`id` text PRIMARY KEY NOT NULL,
	`panel_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`visible` integer DEFAULT true NOT NULL,
	`locked` integer DEFAULT false NOT NULL,
	`include_in_model` integer DEFAULT true NOT NULL,
	`opacity` real DEFAULT 1 NOT NULL,
	`blend_mode` text DEFAULT 'source-over' NOT NULL,
	`group_id` text,
	`asset_hash` text,
	`mask_hash` text,
	`x` real DEFAULT 0 NOT NULL,
	`y` real DEFAULT 0 NOT NULL,
	`width` real DEFAULT 1 NOT NULL,
	`height` real DEFAULT 1 NOT NULL,
	`content` text,
	`font_family` text,
	`font_size` real,
	`font_weight` integer,
	`line_height` real,
	`letter_spacing` real,
	`color` text,
	`align` text,
	`background` text,
	`border_color` text,
	`border_width` real,
	`corner_radius` real,
	`stroke_color` text,
	`stroke_width` real,
	`tail_x` real,
	`tail_y` real,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`panel_id`) REFERENCES `manga_panels`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "manga_panel_layers_position_check" CHECK("__new_manga_panel_layers"."position" >= 0),
	CONSTRAINT "manga_panel_layers_kind_check" CHECK("__new_manga_panel_layers"."kind" in ('paint', 'model', 'text', 'bubble', 'reference', 'group')),
	CONSTRAINT "manga_panel_layers_geometry_check" CHECK("__new_manga_panel_layers"."width" > 0 and "__new_manga_panel_layers"."height" > 0 and "__new_manga_panel_layers"."opacity" >= 0 and "__new_manga_panel_layers"."opacity" <= 1)
);
--> statement-breakpoint
INSERT INTO `__new_manga_panel_layers`("id", "panel_id", "position", "kind", "name", "visible", "locked", "include_in_model", "opacity", "blend_mode", "group_id", "asset_hash", "mask_hash", "x", "y", "width", "height", "content", "font_family", "font_size", "font_weight", "line_height", "letter_spacing", "color", "align", "background", "border_color", "border_width", "corner_radius", "stroke_color", "stroke_width", "tail_x", "tail_y", "created_at", "updated_at") SELECT "id", "panel_id", "position", "kind", "name", "visible", "locked", "include_in_model", "opacity", "blend_mode", NULL, "asset_hash", NULL, "x", "y", "width", "height", "content", "font_family", "font_size", "font_weight", "line_height", "letter_spacing", "color", "align", "background", "border_color", "border_width", "corner_radius", "stroke_color", "stroke_width", "tail_x", "tail_y", "created_at", "updated_at" FROM `manga_panel_layers`;--> statement-breakpoint
DROP TABLE `manga_panel_layers`;--> statement-breakpoint
ALTER TABLE `__new_manga_panel_layers` RENAME TO `manga_panel_layers`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `manga_panel_layers_panel_position_uq` ON `manga_panel_layers` (`panel_id`,`position`);--> statement-breakpoint
CREATE INDEX `manga_panel_layers_panel_idx` ON `manga_panel_layers` (`panel_id`);
