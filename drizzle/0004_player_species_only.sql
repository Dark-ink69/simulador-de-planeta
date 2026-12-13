ALTER TABLE worlds ADD COLUMN player_species_only INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE species ADD COLUMN origin TEXT NOT NULL DEFAULT 'evolution';
--> statement-breakpoint
ALTER TABLE species ADD COLUMN player_allowed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE species SET origin = 'player' WHERE stage = 'multi' AND parent_id IS NULL;
--> statement-breakpoint
UPDATE species SET origin = 'seeded' WHERE stage = 'microbe' AND parent_id IS NULL;
