export const LETTER_LINK_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS letter_link_levels (
  id TEXT NOT NULL,
  content_version INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('daily', 'practice')),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'retired')),
  theme_id TEXT,
  parent_theme_id TEXT,
  target_signature TEXT NOT NULL,
  pack_hash TEXT NOT NULL,
  level_json TEXT NOT NULL,
  audit_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, content_version)
)`,
  `CREATE INDEX IF NOT EXISTS idx_letter_link_levels_pool ON letter_link_levels (mode, difficulty, status)`,
  `CREATE INDEX IF NOT EXISTS idx_letter_link_levels_theme ON letter_link_levels (theme_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS letter_link_daily (
  date TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en-US',
  level_id TEXT NOT NULL,
  content_version INTEGER NOT NULL,
  pack_hash TEXT NOT NULL,
  assigned_by TEXT NOT NULL DEFAULT 'cron',
  created_at TEXT NOT NULL,
  PRIMARY KEY (date, locale)
)`,
  `CREATE INDEX IF NOT EXISTS idx_letter_link_daily_level ON letter_link_daily (level_id, date)`,
];
