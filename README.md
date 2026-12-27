# 우리들의 다정한 명언일력 — 웹(PWA)

피클 앱 없이도 누구나 링크로 열고, 홈 화면에 설치해 쓰는 명언일력입니다.
프론트는 **GitHub Pages**, 데이터·알림은 **Cloudflare Workers + D1** 으로 동작합니다.

- 웹(PWA): https://mj-cha.github.io/daily-quote-calendar/
- API Worker: https://daily-quote-api.mj-awethings.workers.dev
- 아침 알림: **매일 06:00 KST** (`0 21 * * *` UTC) Web Push

## 폴더 구성

| 경로 | 설명 |
| --- | --- |
| `index.html` | 명언일력 화면 (필터·올리기·수정·삭제·좋아요·멤버·사진 자르기·알림 버튼) |
| `manifest.webmanifest`, `sw.js` | PWA 설치·오프라인 캐시·Web Push 수신 |
| `icon-192.png`, `icon-512.png`, `icon-512-maskable.png` | 앱 아이콘 |
| `art-*.jpg` | 기본 그림 6종 |
| `worker/wrangler.toml` | Worker 설정 (Cron `0 21 * * *`, D1 바인딩 `DB`) |
| `worker/schema.sql` | D1 테이블 + 기본 멤버 5명 시드 |
| `worker/src/index.js` | Worker API + Web Push (RFC 8291 aes128gcm / VAPID 자동 키) |

## Cloudflare 배포 (PC에서 3줄)

`worker/` 폴더에서 실행합니다. (wrangler 로그인이 되어 있어야 함: `wrangler login`)

```bash
wrangler d1 create daily-quote-db --update-config --binding DB --location apac
wrangler d1 execute daily-quote-db --remote --file=schema.sql
wrangler deploy
```

1. `d1 create` 가 `wrangler.toml` 에 `[[d1_databases]]` (binding `DB`)를 자동으로 써 넣습니다.
   자동 추가가 안 되면 출력된 `database_id` 를 `wrangler.toml` 의 주석 처리된 `[[d1_databases]]` 블록에 붙여넣고 주석을 푸세요.
2. `d1 execute` 가 테이블 생성과 기본 멤버 5명(`MJ · 제욱 · 소연 · 현우 · 보영`) 시드를 넣습니다.
3. `wrangler deploy` 후 https://daily-quote-api.mj-awethings.workers.dev/api/health 가 `{"ok":true,...}` 를 돌려주면 완료입니다.

> Workers 서브도메인이 `mj-awethings` 가 아니라면 배포 URL이 달라집니다.
> 그때는 `index.html` 의 `API_BASE` 를 실제 URL로 바꾸거나, 링크에 `?api=https://실제주소` 를 붙여 접속하면 됩니다.
> (예: `https://mj-cha.github.io/daily-quote-calendar/?api=https://daily-quote-api.xxx.workers.dev`)

### 알림 (Web Push)

- Cron Trigger `0 21 * * *` (UTC) = **매일 06:00 KST** 에 `scheduled()` 가 구독자 전원에게 "오늘의 한 장이 도착했어요 ☀️" 알림을 보냅니다.
- VAPID 키는 첫 요청 때 자동 생성해 D1 `settings` 테이블에 보관하므로 `wrangler secret` 설정은 필요 없습니다.
- 앱 화면 위 **🔔 알림** 버튼 → 권한 허용 → 구독 정보가 `POST /api/push/subscribe` 로 저장됩니다.
- iPhone 은 **공유 → 홈 화면에 추가** 후 그 앱 아이콘으로 열어야 알림을 켤 수 있습니다(iOS 16.4+).

## API 요약

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/health` | 상태 확인 |
| GET | `/api/load`, `/api/state` | 멤버·카드·좋아요 스냅샷 |
| POST | `/api/entries` | 카드 올리기 |
| PUT | `/api/entries/:id` | 카드 수정 |
| DELETE | `/api/entries/:id` | 카드 삭제 |
| POST | `/api/members/update` | 멤버 이름·태그 변경 |
| POST | `/api/likes/toggle` | 좋아요 토글 (`X-User` 기기키) |
| GET | `/api/push/public-key` | VAPID 공개키 |
| POST | `/api/push/subscribe` | 알림 구독 저장 |
| POST | `/api/push/unsubscribe` | 알림 구독 해지 |

비밀번호·접속 코드는 없습니다(요청대로 공개 링크).
