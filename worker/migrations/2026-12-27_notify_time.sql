-- 2026-12-27: 사람별 알림 시간(notify_time) + 순환 기록(push_log, daily_picks)
-- 실행: wrangler d1 execute daily-quote-db --remote --file=migrations/2026-12-27_notify_time.sql
--
-- 살아 있는 daily-quote-db(entries:1, push_subscriptions:1)에 그대로 적용한다. 데이터 삭제 없음.
-- 새 테이블은 IF NOT EXISTS 라서 다시 돌려도 안전하다.
-- ALTER TABLE ADD COLUMN 은 SQLite 에 IF NOT EXISTS 가 없어 두 번째 실행 때 "duplicate column name"
-- 오류가 날 수 있다(이미 그 열이 있다는 뜻이라 무해). Worker 도 요청 때 빠진 열을 스스로 보충한다.

ALTER TABLE push_subscriptions ADD COLUMN notify_time TEXT NOT NULL DEFAULT '06:00';
ALTER TABLE push_subscriptions ADD COLUMN last_sent_date TEXT;
ALTER TABLE push_subscriptions ADD COLUMN author_id TEXT DEFAULT 'anon';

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
  pick_date TEXT PRIMARY KEY,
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
