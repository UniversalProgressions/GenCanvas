CREATE TABLE `manga_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`position` integer NOT NULL,
	`width` real NOT NULL,
	`height` real NOT NULL,
	`background` text DEFAULT '#ffffff' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "manga_pages_position_check" CHECK("manga_pages"."position" >= 0),
	CONSTRAINT "manga_pages_size_check" CHECK("manga_pages"."width" > 0 and "manga_pages"."height" > 0)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `manga_pages_project_position_uq` ON `manga_pages` (`project_id`,`position`);--> statement-breakpoint
CREATE INDEX `manga_pages_project_idx` ON `manga_pages` (`project_id`);--> statement-breakpoint
CREATE TABLE `manga_panels` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`position` integer NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`width` real NOT NULL,
	`height` real NOT NULL,
	`image_hash` text,
	`image_x` real DEFAULT 0 NOT NULL,
	`image_y` real DEFAULT 0 NOT NULL,
	`image_scale` real DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `manga_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "manga_panels_position_check" CHECK("manga_panels"."position" >= 0),
	CONSTRAINT "manga_panels_geometry_check" CHECK("manga_panels"."width" > 0 and "manga_panels"."height" > 0 and "manga_panels"."image_scale" > 0)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `manga_panels_page_position_uq` ON `manga_panels` (`page_id`,`position`);--> statement-breakpoint
CREATE INDEX `manga_panels_page_idx` ON `manga_panels` (`page_id`);