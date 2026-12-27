# 우리들의 다정한 명언일력 — 웹(PWA)

피클 앱 없이도 누구나 링크로 열고, 홈 화면에 설치해 쓰는 명언일력입니다.
프론트는 **GitHub Pages**, 데이터·알림은 **Cloudflare Workers + D1** 으로 동작합니다.

- 웹(PWA): https://mj-cha.github.io/daily-quote-calendar/
- API Worker: https://daily-quote-api.mj-awethings.workers.dev
- 알림: **사람(기기)별 알림 시간** (KST, 15분 단위 · 기본 06:00) — Cron `*/15 * * * *` UTC 가 15분마다 돌면서 그 시간 칸의 구독자에게 발송

## 폴더 구성

| 경로 | 설명 |
| --- | --- |
| `index.html` | 명언일력 화면 (필터·올리기·수정·삭제·좋아요·멤버·사진 자르기·🔔 알림 설정/미리보기) |
| `manifest.webmanifest`, `sw.js` | PWA 설치·오프라인 캐시·Web Push 수신 (`daily-quote-v4`) |
| `icon-192.png`, `icon-512.png`, `icon-512-maskable.png` | 앱 아이콘 |
| `art-*.jpg` | 기본 그림 6종 |
| `worker/wrangler.toml` | Worker 설정 (Cron `*/15 * * * *`, D1 바인딩 `DB`) |
| `worker/schema.sql` | D1 테이블 + 기본 멤버 5명 시드 (새 DB 설치용) |
| `worker/migrations/2026-12-27_notify_time.sql` | 살아 있는 DB 에 사람별 알림 시간·순환 기록을 더하는 마이그레이션 |
| `worker/src/index.js` | Worker API + Web Push (RFC 8291 aes128gcm / VAPID 자동 키) + 알림 순환 로직 |
| `worker/test/` | Worker 단위·통합 테스트 + 웹/미니앱 UI 테스트 (`python3 run_tests.py`) |

## Cloudflare 배포

`worker/` 폴더에서 실행합니다. (wrangler 로그인이 되어 있어야 함: `wrangler login`)

### 새 DB 로 처음 설치할 때

```bash
wrangler d1 create daily-quote-db --update-config --binding DB --location apac
wrangler d1 execute daily-quote-db --remote --file=schema.sql
wrangler deploy
```

### 이미 돌고 있는 DB 를 업그레이드할 때 (2026-12-27)

```bash
wrangler d1 execute daily-quote-db --remote --file=migrations/2026-12-27_notify_time.sql
wrangler deploy
```

- 마이그레이션은 `push_subscriptions` 에 `notify_time`(기본 `06:00`)·`last_sent_date`·`author_id` 열을 더하고 `push_log`·`daily_picks` 테이블을 만듭니다. 기존 데이터는 그대로 남습니다.
- Worker 도 요청 때 빠진 열·테이블을 스스로 보충하므로, 배포를 먼저 해도 동작합니다.
- 배포 후 https://daily-quote-api.mj-awethings.workers.dev/api/health 가 `{"ok":true,...,"pushCronUtc":"*/15 * * * *","pushMode":"per-user-time","unshownEntriesCount":...,"exhausted":...}` 를 돌려주면 완료입니다.

> Workers 서브도메인이 `mj-awethings` 가 아니라면 배포 URL이 달라집니다.
> 그때는 `index.html` 의 `API_BASE` 를 실제 URL로 바꾸거나, 링크에 `?api=https://실제주소` 를 붙여 접속하면 됩니다.

### 알림 (Web Push) · 순환 규칙

- 앱 위 **🔔 알림** → 알림 화면 미리보기 · 내 알림 시간(15분 단위, 기기별 `localStorage` + 서버 `notify_time`) · **알림 켜기 / 시간 저장 / 테스트 알림 / 알림 끄기**.
- 발송 순서: ① 아직 푸시로 나가지 않은 **사용자 글 중 가장 새 글** → ② 다 돌았으면 **직전 글을 뺀 랜덤** → ③ 올라온 글이 없으면 **타카하시 수첩대상 기본 문장**.
- 알림 제목에는 항상 그날의 KST 날짜(`12월 28일 (월) · 오늘의 한 장`)가 들어가고, 보여 줄 새 사용자 글이 다 돌면 본문 아래에 `보여줄 새 카드가 다 돌았어요 · 새 문장을 올려 주세요` 가 붙습니다(`/api/push/preview`·`/api/health` 의 `exhausted: true`).
- 같은 날 모든 구독자는 같은 카드(`daily_picks`)를 받고, 사람마다 정한 시간 칸에 각자 한 번만 받습니다(`last_sent_date`).
- VAPID 키는 첫 요청 때 자동 생성해 D1 `settings` 테이블에 보관하므로 `wrangler secret` 설정은 필요 없습니다.
- iPhone 은 **공유 → 홈 화면에 추가** 후 그 앱 아이콘으로 열어야 알림을 켤 수 있습니다(iOS 16.4+).

## API 요약

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/health` | 상태·알림 순환 현황 (`unshownEntriesCount`, `totalEntriesCount`, `exhausted`) |
| GET | `/api/load`, `/api/state` | 멤버·카드·좋아요 스냅샷 |
| POST | `/api/entries` | 카드 올리기 |
| PUT | `/api/entries/:id` | 카드 수정 |
| DELETE | `/api/entries/:id` | 카드 삭제 |
| POST | `/api/members/update` | 멤버 이름·태그 변경 |
| POST | `/api/likes/toggle` | 좋아요 토글 (`X-User` 기기키) |
| GET | `/api/push/public-key` | VAPID 공개키 |
| POST | `/api/push/subscribe` | 알림 구독 저장 (`notifyTime`(선택), `authorId`(선택)) |
| POST | `/api/push/settings` | 이 기기의 알림 시간(`notifyTime`) 변경 |
| POST | `/api/push/unsubscribe` | 알림 구독 해지 |
| POST | `/api/push/test` | 지금 이 기기로 테스트 알림 (오늘 날짜·다음 카드, 순환은 소비하지 않음) |
| GET | `/api/push/preview` | 다음 알림 미리보기 (`?endpoint=` 로 구독 여부·시간 포함) |

비밀번호·접속 코드는 없습니다(요청대로 공개 링크).
