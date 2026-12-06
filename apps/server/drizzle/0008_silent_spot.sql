ALTER TABLE `manga_panels` ADD `image_rotation` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `manga_panels` ADD `image_flip_x` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `manga_panels` ADD `image_flip_y` integer DEFAULT false NOT NULL;