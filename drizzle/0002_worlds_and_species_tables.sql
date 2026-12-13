DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE worlds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  star_type TEXT NOT NULL,
  water_pct INTEGER NOT NULL,
  atmosphere TEXT NOT NULL,
  rotation_hours REAL NOT NULL,
  temp_c INTEGER NOT NULL,
  moons INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  age_years REAL NOT NULL DEFAULT 0,
  seeded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE species (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  world_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  stage TEXT NOT NULL,
  genome TEXT NOT NULL,
  population INTEGER NOT NULL,
  extinct INTEGER NOT NULL DEFAULT 0,
  born_year REAL NOT NULL DEFAULT 0,
  parent_id INTEGER,
  created_at INTEGER NOT NULL
);
