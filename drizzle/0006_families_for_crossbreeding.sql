CREATE TABLE families (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  world_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  color_hue REAL NOT NULL DEFAULT 0.45,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
ALTER TABLE species ADD COLUMN family_id INTEGER;
