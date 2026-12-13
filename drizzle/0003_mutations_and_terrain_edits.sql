ALTER TABLE worlds ADD COLUMN mutations_enabled INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE worlds ADD COLUMN terrain_edits TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE species ADD COLUMN mutation TEXT;
