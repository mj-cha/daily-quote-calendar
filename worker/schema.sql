-- 우리들의 다정한 명언일력 — Cloudflare D1 스키마
-- 실행: wrangler d1 execute daily-quote-db --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 99
);

CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('quote', 'health')),
  author_id TEXT NOT NULL,
  title_ko TEXT NOT NULL,
  sub_text TEXT NOT NULL DEFAULT '',
  lines_json TEXT NOT NULL DEFAULT '[]',
  story TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  art TEXT NOT NULL DEFAULT 'art-asong-morning.jpg',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS likes (
  entry_key TEXT NOT NULL,
  user_key TEXT NOT NULL,
  PRIMARY KEY (entry_key, user_key)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_key TEXT NOT NULL DEFAULT 'anon',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO members (id, name, tag, sort_order) VALUES
  ('mj', '차명진', 'MJ', 1),
  ('jewook', '백제욱', '제욱', 2),
  ('soyeon', '이소연', '소연', 3),
  ('hyunwoo', '송현우', '현우', 4),
  ('boyoung', '유보영', '보영', 5);
