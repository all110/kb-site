CREATE TABLE IF NOT EXISTS kb_private_books (
  id text PRIMARY KEY,
  name text NOT NULL,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kb_private_docs (
  slug text PRIMARY KEY,
  book_id text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  sort integer NOT NULL DEFAULT 0,
  updated_at text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_kb_private_docs_book ON kb_private_docs(book_id);

ALTER TABLE kb_private_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE kb_private_docs ENABLE ROW LEVEL SECURITY;
