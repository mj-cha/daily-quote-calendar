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
  created_at TEXT NOT NULL,
  notify_time TEXT NOT NULL DEFAULT '06:00',   -- 사람별 알림 시간 (KST, 15분 칸 HH:MM)
  last_sent_date TEXT,                         -- 마지막으로 푸시 보낸 KST 날짜 (YYYY-MM-DD)
  author_id TEXT DEFAULT 'anon'
);

CREATE TABLE IF NOT EXISTS push_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT,
  entry_id INTEGER,
  quote_key TEXT,
  kind TEXT NOT NULL DEFAULT '',
  sent_date TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_log_entry ON push_log (entry_id);
CREATE INDEX IF NOT EXISTS idx_push_log_quote ON push_log (quote_key);

CREATE TABLE IF NOT EXISTS daily_picks (
  pick_date TEXT PRIMARY KEY,                  -- KST 날짜 (YYYY-MM-DD)
  quote_key TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT '',
  entry_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  exhausted INTEGER NOT NULL DEFAULT 0,
  title_ko TEXT NOT NULL DEFAULT '',
  sub_text TEXT NOT NULL DEFAULT '',
  author_id TEXT NOT NULL DEFAULT '',
  author_tag TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ''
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
