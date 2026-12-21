-- Phase 4B: Global FEN/ply-keyed AI commentary cache for top-GM broadcast & curated games.
CREATE TABLE IF NOT EXISTS master_commentary_cache (
  cache_key TEXT PRIMARY KEY,
  game_key TEXT NOT NULL,
  ply INTEGER NOT NULL,
  locale TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  model TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_master_commentary_created
  ON master_commentary_cache(created_at DESC);
