ALTER TABLE `manga_panel_layers` ADD `auto_fit` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `manga_panel_layers` ADD `min_font_size` real DEFAULT 8 NOT NULL;--> statement-breakpoint
ALTER TABLE `manga_panel_layers` ADD `shadow_color` text;--> statement-breakpoint
ALTER TABLE `manga_panel_layers` ADD `shadow_blur` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `manga_panel_layers` ADD `shadow_offset_x` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `manga_panel_layers` ADD `shadow_offset_y` real DEFAULT 0 NOT NULL;