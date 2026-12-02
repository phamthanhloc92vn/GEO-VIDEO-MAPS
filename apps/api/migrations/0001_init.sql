-- GeoVideo API: projects, assets, renders.
-- Apply: npx wrangler d1 migrations apply geovideo --remote   (or --local for wrangler dev)

CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  spec        TEXT NOT NULL,            -- VideoSpec JSON (validated with parseVideoSpec)
  brief       TEXT,                     -- ProjectBrief JSON (optional)
  created_at  INTEGER NOT NULL,         -- unix ms
  updated_at  INTEGER NOT NULL
);

CREATE TABLE assets (
  id            TEXT PRIMARY KEY,       -- ast_<hex>; specs reference it as "asset:<id>"
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'logo', 'floorplan')),
  source        TEXT NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'generated')),
  name          TEXT,                   -- original file name
  r2_key        TEXT NOT NULL UNIQUE,
  content_type  TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_assets_project ON assets (project_id, created_at);

CREATE TABLE renders (
  id                 TEXT PRIMARY KEY,  -- rnd_<hex>
  project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  state              TEXT NOT NULL CHECK (state IN ('queued', 'voiceover', 'rendering', 'done', 'failed', 'cancelled')),
  progress           REAL NOT NULL DEFAULT 0,       -- 0..1 over the whole pipeline
  stage              TEXT,                          -- human readable current step
  backend            TEXT NOT NULL,                 -- 'lambda' | 'local'
  quality            TEXT NOT NULL DEFAULT 'preview720',
  voiceover          INTEGER NOT NULL DEFAULT 1,
  voice_provider     TEXT,
  voice              TEXT,
  voice_speed        INTEGER,
  spec               TEXT NOT NULL,                 -- spec snapshot at enqueue time (asset: references)
  voiced_spec        TEXT,                          -- spec after voice-over (scenes lengthened, narrationAudio)
  tick               INTEGER NOT NULL DEFAULT 0,    -- identifies the one live queue message
  cancel_requested   INTEGER NOT NULL DEFAULT 0,
  backend_handle     TEXT,                          -- JSON returned by RenderBackend.start
  lambda_render_id   TEXT,
  lambda_bucket      TEXT,
  mp4_key            TEXT,
  srt_key            TEXT,
  preview_key        TEXT,
  info               TEXT,                          -- JSON: durationSec, width, height, fps, sizeBytes, hasAudio, changes...
  error_code         TEXT,
  error              TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  started_at         INTEGER,
  finished_at        INTEGER,
  deadline_at        INTEGER NOT NULL
);
CREATE INDEX idx_renders_project ON renders (project_id, created_at DESC);
CREATE INDEX idx_renders_state ON renders (state, updated_at);
