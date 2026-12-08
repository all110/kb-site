CREATE TABLE IF NOT EXISTS kb_progress (
  slug text PRIMARY KEY,
  top integer NOT NULL DEFAULT 0,
  progress real NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false,
  ts bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kb_comments (
  id bigserial PRIMARY KEY,
  slug text NOT NULL,
  quote text NOT NULL DEFAULT '',
  body text NOT NULL,
  resolved boolean NOT NULL DEFAULT false,
  ts bigint NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_kb_comments_slug ON kb_comments(slug);

ALTER TABLE kb_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE kb_comments ENABLE ROW LEVEL SECURITY;
