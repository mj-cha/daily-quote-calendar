/**
 * 우리들의 다정한 명언일력 — Cloudflare Worker API
 *
 * - D1 바인딩: DB
 * - Cron Trigger: 매시 00·15·30·45분 (UTC) — 구독자 각자의 notify_time(15분 단위, KST) 칸에 Web Push
 * - VAPID 키는 첫 요청 때 자동 생성해 D1 settings 테이블에 보관합니다(별도 시크릿 설정 불필요).
 *
 * 라우트
 *   GET    /api/health
 *   GET    /api/load            GET /api/state
 *   POST   /api/entries         PUT /api/entries/:id       DELETE /api/entries/:id
 *   POST   /api/members/update
 *   POST   /api/likes/toggle
 *   GET    /api/push/public-key POST /api/push/subscribe   POST /api/push/unsubscribe
 *   POST   /api/push/settings   POST /api/push/test        GET  /api/push/preview
 */

const SERVICE = "daily-quote-api";
const VAPID_SUBJECT = "https://github.com/mj-cha";
const PUSH_CRON_UTC = "*/15 * * * *"; // 15분마다 실행 → 구독자별 notify_time(KST) 칸에 발송
const PUSH_MODE = "per-user-time";
const DEFAULT_NOTIFY_TIME = "06:00";
const NOTIFY_STEP_MIN = 15;
const EXHAUSTED_FOOTER = "보여줄 새 카드가 다 돌았어요 · 새 문장을 올려 주세요";

// 사용자 글이 하나도 없을 때 쓰는 타카하시 수첩대상 기본 문장 풀 (index.html 의 TAKAHASHI_QUOTES 와 같은 id·문장)
const BUILTIN_QUOTES = [
  { id: "t30-grand", ko: "기운 챙겼어?" },
  { id: "t28-escape", ko: "도망치렴. 도망치지 말라고 하는 건 인간뿐이야." },
  { id: "t29-grand", ko: "오늘은 누구를 기쁘게 해 줄까?" },
  { id: "t30-ito", ko: "쟤가 이득 본 건, 내 손해가 아니야." },
  { id: "t30-higashi", ko: "이렇게 예쁜 아침이, 매일 오고 있었던 거야?" },
  { id: "t30-hirano", ko: "오늘은 나랑 약속이 있어서…" },
  { id: "t30-mom", ko: "많이 걱정했던 것도 다 행복이었어." },
  { id: "t30-life", ko: "지금, 인생 하는 중이네~" },
  { id: "t30-mistake", ko: "자, 신나게 틀려 보자!" },
  { id: "t29-cloud", ko: "나는 지금 구름 샤워 중이야!" },
  { id: "t29-oh", ko: "‘오!’ 하는 사이에 지난 인생이었어." },
  { id: "t29-short", ko: "인생은 말야, 조금씩 모자라서 재밌는 거야." },
  { id: "t29-nothing", ko: "난 커서 아무것도 안 될 거야!" },
  { id: "t29-pain", ko: "모든 아픔은 다 성장통이야." },
  { id: "t29-eyelid", ko: "지금 내 눈꺼풀 위에 행복이 내려앉았어." },
  { id: "t28-grand", ko: "나이는 먹는 게 아니라, 감사히 받는 거야." },
  { id: "t28-radio", ko: "라디오 좀 밝혀 줘." },
  { id: "t28-shake", ko: "다리가 떨리는 건, 맞서고 있다는 증거야." },
  { id: "t28-someday", ko: "‘언젠가’는 네가 직접 마중 나가야 해." },
  { id: "t28-bye", ko: "정말 좋아하니까, 바이바이해도 괜찮아." },
  { id: "t28-yesterday", ko: "어제까지의 내가 괜찮다고 말해 줬어." },
  { id: "t27-grand", ko: "네 안엔 여러 명의 네가 있어도 괜찮아." },
  { id: "t27-seat", ko: "다시 태어나면 내가 양보할게." },
  { id: "t27-first", ko: "‘처음’을 즐겨 봐!" },
  { id: "t27-tomorrow", ko: "내일 일정은 ‘기운 차리기’야." },
  { id: "t26-grand", ko: "행복해, 왜냐면 나니까!" },
  { id: "t26-breeze", ko: "인생에 소중한 건 산들바람이야." },
  { id: "t26-drum", ko: "두근거리는 건 말야, 힘내자고 용기의 북이 울리는 거야." },
  { id: "t24-tie", ko: "인연은 끊는 게 아니라, 푸는 거야." },
  { id: "t12-stop", ko: "잠시 멈춰 서는 것도 하나의 ‘움직임’이야." },
];

const DEFAULT_ART = "art-asong-morning.jpg";
const ALLOWED_ARTS = new Set([
  "",
  "art-asong-morning.jpg",
  "art-asong-walk.jpg",
  "art-garden.jpg",
  "art-twilight.jpg",
  "art-ocean.jpg",
  "art-cafe.jpg",
]);

const DEFAULT_MEMBERS = [
  { id: "mj", name: "차명진", tag: "MJ", sortOrder: 1 },
  { id: "jewook", name: "백제욱", tag: "제욱", sortOrder: 2 },
  { id: "soyeon", name: "이소연", tag: "소연", sortOrder: 3 },
  { id: "hyunwoo", name: "송현우", tag: "현우", sortOrder: 4 },
  { id: "boyoung", name: "유보영", tag: "보영", sortOrder: 5 },
];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-User",
  "Access-Control-Max-Age": "86400",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS,
    },
  });
}

// ---------- 공통 유틸 ----------

function encodeUtf8(str) {
  return new TextEncoder().encode(str);
}

function bytesToB64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(input) {
  let s = String(input || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function kstDateString(nowMs = Date.now()) {
  return new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAY_KO_SHORT = ["일", "월", "화", "수", "목", "금", "토"];

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** 현재 시각의 KST 날짜·시각과 15분 칸(bucket, HH:MM)을 돌려준다 */
function kstParts(nowMs = Date.now()) {
  const d = new Date(nowMs + KST_OFFSET_MS);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  const da = d.getUTCDate();
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  const bucketMm = Math.floor(mm / NOTIFY_STEP_MIN) * NOTIFY_STEP_MIN;
  return {
    date: `${y}-${pad2(mo)}-${pad2(da)}`,
    year: y,
    month: mo,
    day: da,
    hh,
    mm,
    time: `${pad2(hh)}:${pad2(mm)}`,
    bucket: `${pad2(hh)}:${pad2(bucketMm)}`,
    weekdayIdx: d.getUTCDay(),
    weekday: WEEKDAY_KO_SHORT[d.getUTCDay()],
  };
}

/** "YYYY-MM-DD" → { monthDay: "12월 28일 (월)", title: "12월 28일 (월) · 오늘의 한 장", full } */
function formatKstDate(dateStr) {
  const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { date: String(dateStr || ""), monthDay: "", weekday: "", full: "", title: "오늘의 한 장" };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const wd = WEEKDAY_KO_SHORT[new Date(Date.UTC(y, mo - 1, da)).getUTCDay()];
  const monthDay = `${mo}월 ${da}일 (${wd})`;
  return {
    date: `${y}-${pad2(mo)}-${pad2(da)}`,
    monthDay,
    weekday: wd,
    full: `${y}년 ${mo}월 ${da}일 (${wd}요일)`,
    title: `${monthDay} · 오늘의 한 장`,
  };
}

/** "7:30" → "07:30", "07:22" → "07:15" (15분 칸). 형식이 틀리면 null */
function normalizeNotifyTime(value) {
  const s = String(value == null ? "" : value).trim();
  const m = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Math.floor(Number(m[2]) / NOTIFY_STEP_MIN) * NOTIFY_STEP_MIN;
  return `${pad2(hh)}:${pad2(mm)}`;
}

function shortenQuote(text, maxLen = 90) {
  const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1) + "…" : s;
}

async function safeJson(request) {
  try {
    const data = await request.json();
    return data && typeof data === "object" ? data : {};
  } catch (_) {
    return {};
  }
}

function cleanUrl(url) {
  const u = String(url == null ? "" : url).trim();
  if (!u) return "";
  if (u.startsWith("https://") || u.startsWith("http://")) return u.slice(0, 400);
  return "";
}

function cleanArt(art) {
  const a = String(art == null ? "" : art).trim();
  if (ALLOWED_ARTS.has(a)) return a;
  if (/^data:image\/(jpeg|png|webp);base64,/.test(a) && a.length <= 200000) return a;
  return DEFAULT_ART;
}

function normalizeEntry(body) {
  const kind = body.kind === "health" ? "health" : "quote";
  const authorId = String(body.authorId == null ? "mj" : body.authorId).trim().slice(0, 40) || "mj";
  const titleKo = String(body.titleKo == null ? "" : body.titleKo).trim().slice(0, 220);
  if (!titleKo) return { error: "문장이나 제목을 입력해 주세요." };
  const subText = String(body.subText == null ? "" : body.subText).trim().slice(0, 300);
  const story = String(body.story == null ? "" : body.story).trim().slice(0, 500);
  const sourceUrl = cleanUrl(body.sourceUrl);
  const art = cleanArt(body.art);

  const rawLines = body.lines;
  let lines;
  if (typeof rawLines === "string") lines = rawLines.split(/\r?\n/);
  else if (Array.isArray(rawLines)) lines = rawLines.map((x) => String(x));
  else lines = [];
  lines = lines.map((s) => s.trim()).filter(Boolean).slice(0, 8).map((s) => s.slice(0, 140));

  return { kind, authorId, titleKo, subText, lines, story, sourceUrl, art };
}

// ---------- D1 ----------

async function ensureMembers(env) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM members").first();
  if (row && Number(row.c) === 0) {
    await env.DB.batch(
      DEFAULT_MEMBERS.map((m) =>
        env.DB.prepare("INSERT OR IGNORE INTO members (id, name, tag, sort_order) VALUES (?, ?, ?, ?)").bind(
          m.id, m.name, m.tag, m.sortOrder
        )
      )
    );
  }
}

async function readSnapshot(env) {
  await ensureMembers(env);

  const membersRes = await env.DB.prepare(
    "SELECT id, name, tag FROM members ORDER BY sort_order, id"
  ).all();

  const entriesRes = await env.DB.prepare(
    "SELECT id, kind, author_id, title_ko, sub_text, lines_json, story, source_url, art, created_at " +
      "FROM entries ORDER BY id DESC LIMIT 200"
  ).all();

  const likesRes = await env.DB.prepare(
    "SELECT entry_key, COUNT(*) AS cnt FROM likes GROUP BY entry_key"
  ).all();

  const members = (membersRes.results || []).map((r) => ({ id: r.id, name: r.name, tag: r.tag }));

  const entries = (entriesRes.results || []).map((r) => {
    let lines = [];
    try {
      lines = JSON.parse(r.lines_json || "[]");
    } catch (_) {
      lines = [];
    }
    if (!Array.isArray(lines)) lines = [];
    return {
      id: r.id,
      kind: r.kind,
      authorId: r.author_id,
      titleKo: r.title_ko,
      subText: r.sub_text || "",
      lines: lines.slice(0, 8).map(String),
      story: r.story || "",
      sourceUrl: r.source_url || "",
      art: cleanArt(r.art),
      createdAt: r.created_at,
    };
  });

  const likeCounts = {};
  for (const r of likesRes.results || []) likeCounts[r.entry_key] = Number(r.cnt);

  return { members, entries, likeCounts };
}

// ---------- Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) ----------

async function hkdfSha256(ikm, salt, info, lengthBytes) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

async function importP256PrivateForEcdh(dB64, publicRawBytes) {
  const d = b64urlToBytes(dB64);
  const x = publicRawBytes.slice(1, 33);
  const y = publicRawBytes.slice(33, 65);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: bytesToB64url(x),
    y: bytesToB64url(y),
    d: bytesToB64url(d),
    ext: true,
  };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
}

/**
 * RFC 8291 aes128gcm 페이로드 암호화.
 * override(선택): { asPrivateB64, asPublicBytes, salt } — RFC 8291 테스트 벡터 검증용.
 */
async function encryptPushPayload(payloadBytes, uaPublicB64, authSecretB64, override = {}) {
  const uaPublic = b64urlToBytes(uaPublicB64); // 65바이트 비압축 P-256 공개키
  const authSecret = b64urlToBytes(authSecretB64); // 16바이트

  let asPrivateKey;
  let asPublic;

  if (override.asPrivateB64 && override.asPublicBytes) {
    asPrivateKey = await importP256PrivateForEcdh(override.asPrivateB64, override.asPublicBytes);
    asPublic = override.asPublicBytes;
  } else {
    const kp = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
    asPrivateKey = kp.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  }

  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivateKey, 256)
  );

  const salt = override.salt || crypto.getRandomValues(new Uint8Array(16));

  // key_info = "WebPush: info" || 0x00 || ua_public || as_public
  const keyInfo = concatBytes(encodeUtf8("WebPush: info\u0000"), uaPublic, asPublic);
  const prkKey = await hkdfSha256(ecdhSecret, authSecret, keyInfo, 32);

  const cek = await hkdfSha256(prkKey, salt, encodeUtf8("Content-Encoding: aes128gcm\u0000"), 16);
  const nonce = await hkdfSha256(prkKey, salt, encodeUtf8("Content-Encoding: nonce\u0000"), 12);

  // 단일 레코드: payload || 0x02 (마지막 레코드 구분자)
  const record = concatBytes(payloadBytes, new Uint8Array([0x02]));
  const cekKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, cekKey, record)
  );

  // 헤더: salt(16) || rs(4, 빅엔디언 4096) || idlen(1=65) || as_public(65)
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = 65;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

async function getVapidKeys(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'vapid'").first();
  if (row && row.value) {
    try {
      const parsed = JSON.parse(row.value);
      if (parsed && parsed.publicKey && parsed.privateJwk) return parsed;
    } catch (_) {}
  }

  const kp = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));

  const record = {
    publicKey: bytesToB64url(pubRaw),
    privateJwk: { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d },
  };

  await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid', ?)")
    .bind(JSON.stringify(record))
    .run();

  // 동시에 생성됐을 수 있으니 저장된 값을 다시 읽어 사용
  const saved = await env.DB.prepare("SELECT value FROM settings WHERE key = 'vapid'").first();
  if (saved && saved.value) return JSON.parse(saved.value);
  return record;
}

async function createVapidJwt(audience, keys) {
  const header = { typ: "JWT", alg: "ES256" };
  const payload = {
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: VAPID_SUBJECT,
  };
  const signingInput =
    bytesToB64url(encodeUtf8(JSON.stringify(header))) +
    "." +
    bytesToB64url(encodeUtf8(JSON.stringify(payload)));

  const key = await crypto.subtle.importKey(
    "jwk",
    keys.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encodeUtf8(signingInput))
  );
  return signingInput + "." + bytesToB64url(sig);
}

async function sendWebPush(sub, payloadBytes, keys) {
  const body = await encryptPushPayload(payloadBytes, sub.p256dh, sub.auth);
  const audience = new URL(sub.endpoint).origin;
  const jwt = await createVapidJwt(audience, keys);

  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Encoding": "aes128gcm",
      "TTL": "86400",
      "Urgency": "normal",
      "Authorization": `vapid t=${jwt}, k=${keys.publicKey}`,
    },
    body,
  });
  return res.status;
}

// ---------- 알림 순환: 새 글 우선 → 랜덤 순환 → (없으면) 타카하시 기본 문장 ----------

let __schemaReady = false;

/** live D1 에도 안전하게: 새 테이블은 IF NOT EXISTS, 빠진 열은 ALTER 로 보충 (migration 전이어도 동작) */
async function ensurePushSchema(env, { force = false } = {}) {
  if (__schemaReady && !force) return;
  try {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS push_log (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
        "endpoint TEXT, " +
        "entry_id INTEGER, " +
        "quote_key TEXT, " +
        "kind TEXT NOT NULL DEFAULT '', " +
        "sent_date TEXT NOT NULL, " +
        "sent_at TEXT NOT NULL, " +
        "is_test INTEGER NOT NULL DEFAULT 0)"
    ).run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_push_log_entry ON push_log (entry_id)").run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_push_log_quote ON push_log (quote_key)").run();
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS daily_picks (" +
        "pick_date TEXT PRIMARY KEY, " +
        "quote_key TEXT NOT NULL DEFAULT '', " +
        "kind TEXT NOT NULL DEFAULT '', " +
        "entry_id INTEGER, " +
        "reason TEXT NOT NULL DEFAULT '', " +
        "exhausted INTEGER NOT NULL DEFAULT 0, " +
        "title_ko TEXT NOT NULL DEFAULT '', " +
        "sub_text TEXT NOT NULL DEFAULT '', " +
        "author_id TEXT NOT NULL DEFAULT '', " +
        "author_tag TEXT NOT NULL DEFAULT '', " +
        "body TEXT NOT NULL DEFAULT '', " +
        "created_at TEXT NOT NULL DEFAULT '')"
    ).run();
    const colsRes = await env.DB.prepare("PRAGMA table_info(push_subscriptions)").all();
    const cols = new Set((colsRes.results || []).map((r) => r.name));
    const addCols = [
      ["notify_time", "TEXT NOT NULL DEFAULT '06:00'"],
      ["last_sent_date", "TEXT"],
      ["author_id", "TEXT DEFAULT 'anon'"],
    ];
    for (const [name, ddl] of addCols) {
      if (!cols.has(name)) {
        try {
          await env.DB.prepare(`ALTER TABLE push_subscriptions ADD COLUMN ${name} ${ddl}`).run();
        } catch (_) {}
      }
    }
    __schemaReady = true;
  } catch (err) {
    console.log("schema ensure skipped", err && err.message);
  }
}

/**
 * 오늘(또는 다음) 알림에 띄울 한 장 고르기 — 순수 함수.
 *  1) 아직 한 번도 푸시로 나가지 않은 사용자 글 중 가장 새 글(id 큰 것)
 *  2) 사용자 글이 있지만 모두 한 번씩 나갔으면 → 직전에 보낸 글을 뺀 랜덤(글이 1장이면 그 글)
 *  3) 사용자 글이 하나도 없으면 → 타카하시 수첩대상 기본 문장(안 나간 것 먼저, 다 돌면 직전 것 빼고 랜덤)
 * exhausted = 보여줄 새 사용자 글이 없음
 */
function selectNextPick({
  entries,
  members,
  shownEntryIds,
  lastEntryId,
  builtinQuotes,
  shownQuoteKeys,
  lastQuoteKey,
  random = Math.random,
}) {
  const memberTags = {};
  for (const m of members || []) memberTags[m.id] = m.tag || m.name || m.id;

  const userEntries = (entries || [])
    .slice()
    .sort((a, b) => Number(b.id) - Number(a.id));
  const shownEntries = shownEntryIds instanceof Set ? shownEntryIds : new Set((shownEntryIds || []).map(Number));
  const shownQuotes = shownQuoteKeys instanceof Set ? shownQuoteKeys : new Set(shownQuoteKeys || []);

  const pickRandom = (pool) => {
    const r = Number(random());
    const idx = Number.isFinite(r) ? Math.min(pool.length - 1, Math.max(0, Math.floor(r * pool.length))) : 0;
    return pool[idx];
  };

  const fromUserEntry = (e, reason, exhausted) => {
    const tag = memberTags[e.authorId] || e.authorId || "함께";
    return {
      kind: "user",
      entryId: Number(e.id),
      quoteKey: `u_${e.id}`,
      titleKo: e.titleKo || "",
      subText: e.subText || "",
      authorId: e.authorId || "",
      authorTag: tag,
      createdAt: e.createdAt || "",
      body: `“${shortenQuote(e.titleKo)}” — ${tag} 추천`,
      reason,
      exhausted,
    };
  };

  const unshownEntries = userEntries.filter((e) => !shownEntries.has(Number(e.id)));
  if (unshownEntries.length) {
    return fromUserEntry(unshownEntries[0], "new", false);
  }

  if (userEntries.length) {
    let pool = userEntries;
    if (userEntries.length > 1 && lastEntryId != null) {
      const withoutLast = userEntries.filter((e) => Number(e.id) !== Number(lastEntryId));
      if (withoutLast.length) pool = withoutLast;
    }
    return fromUserEntry(pickRandom(pool), "repeat", true);
  }

  const quotes = builtinQuotes || [];
  if (quotes.length) {
    const unshownQuotes = quotes.filter((q) => !shownQuotes.has(q.id));
    let pool = unshownQuotes;
    let reason = "builtin";
    if (!pool.length) {
      pool = quotes;
      if (quotes.length > 1 && lastQuoteKey) {
        const withoutLast = quotes.filter((q) => q.id !== lastQuoteKey);
        if (withoutLast.length) pool = withoutLast;
      }
    }
    const q = pickRandom(pool);
    return {
      kind: "builtin",
      entryId: null,
      quoteKey: q.id,
      titleKo: q.ko,
      subText: "",
      authorId: "takahashi",
      authorTag: "타카하시",
      createdAt: "",
      body: `“${shortenQuote(q.ko)}” — 타카하시 수첩대상`,
      reason,
      exhausted: true,
    };
  }

  return {
    kind: "empty",
    entryId: null,
    quoteKey: "",
    titleKo: "오늘의 한 장",
    subText: "",
    authorId: "",
    authorTag: "",
    createdAt: "",
    body: "아직 보여 드릴 카드가 없어요. 새 문장을 한 장 올려 주세요.",
    reason: "empty",
    exhausted: true,
  };
}

async function loadPickContext(env) {
  const membersRes = await env.DB.prepare("SELECT id, name, tag FROM members ORDER BY sort_order, id").all();
  const entriesRes = await env.DB.prepare(
    "SELECT id, kind, author_id, title_ko, sub_text, created_at FROM entries ORDER BY id DESC LIMIT 200"
  ).all();
  const entries = (entriesRes.results || []).map((r) => ({
    id: Number(r.id),
    kind: r.kind,
    authorId: r.author_id,
    titleKo: r.title_ko,
    subText: r.sub_text || "",
    createdAt: r.created_at || "",
  }));

  let shownEntryIds = new Set();
  let lastEntryId = null;
  let shownQuoteKeys = new Set();
  let lastQuoteKey = null;
  try {
    const shownRes = await env.DB.prepare(
      "SELECT DISTINCT entry_id FROM push_log WHERE is_test = 0 AND entry_id IS NOT NULL"
    ).all();
    shownEntryIds = new Set((shownRes.results || []).map((r) => Number(r.entry_id)));
    const lastRes = await env.DB.prepare(
      "SELECT entry_id FROM push_log WHERE is_test = 0 AND entry_id IS NOT NULL ORDER BY id DESC LIMIT 1"
    ).first();
    if (lastRes && lastRes.entry_id != null) lastEntryId = Number(lastRes.entry_id);

    const shownQRes = await env.DB.prepare(
      "SELECT DISTINCT quote_key FROM push_log WHERE is_test = 0 AND quote_key IS NOT NULL AND entry_id IS NULL"
    ).all();
    shownQuoteKeys = new Set((shownQRes.results || []).map((r) => String(r.quote_key)));
    const lastQRes = await env.DB.prepare(
      "SELECT quote_key FROM push_log WHERE is_test = 0 AND quote_key IS NOT NULL AND entry_id IS NULL ORDER BY id DESC LIMIT 1"
    ).first();
    if (lastQRes && lastQRes.quote_key) lastQuoteKey = String(lastQRes.quote_key);
  } catch (_) {}

  return {
    members: (membersRes.results || []).map((r) => ({ id: r.id, name: r.name, tag: r.tag })),
    entries,
    shownEntryIds,
    lastEntryId,
    shownQuoteKeys,
    lastQuoteKey,
  };
}

const PICK_COLUMNS =
  "pick_date, quote_key, kind, entry_id, reason, exhausted, title_ko, sub_text, author_id, author_tag, body, created_at";

function rowToPick(r) {
  return {
    pickDate: r.pick_date || null,
    quoteKey: r.quote_key || "",
    kind: r.kind || "",
    entryId: r.entry_id == null ? null : Number(r.entry_id),
    reason: r.reason || "new",
    exhausted: !!Number(r.exhausted),
    titleKo: r.title_ko || "",
    subText: r.sub_text || "",
    authorId: r.author_id || "",
    authorTag: r.author_tag || "",
    body: r.body || "",
    createdAt: r.created_at || "",
  };
}

/**
 * 그 날짜(KST)의 한 장을 정한다. 이미 정해져 있으면 그 카드를 그대로 돌려준다(모든 구독자가 같은 날 같은 카드).
 * persist=false: 저장하지 않고 후보만 계산(미리보기·테스트용, 순환을 소비하지 않음)
 */
async function resolveDailyPick(env, dateKst, { persist = true, random = Math.random } = {}) {
  await ensurePushSchema(env);
  const existing = await env.DB.prepare(
    `SELECT ${PICK_COLUMNS} FROM daily_picks WHERE pick_date = ?`
  )
    .bind(dateKst)
    .first();
  if (existing) return rowToPick(existing);

  const ctx = await loadPickContext(env);
  const candidate = selectNextPick({
    entries: ctx.entries,
    members: ctx.members,
    shownEntryIds: ctx.shownEntryIds,
    lastEntryId: ctx.lastEntryId,
    builtinQuotes: BUILTIN_QUOTES,
    shownQuoteKeys: ctx.shownQuoteKeys,
    lastQuoteKey: ctx.lastQuoteKey,
    random,
  });
  candidate.pickDate = dateKst;
  if (!persist) return candidate;

  await env.DB.prepare(
    "INSERT OR IGNORE INTO daily_picks (pick_date, quote_key, kind, entry_id, reason, exhausted, title_ko, sub_text, author_id, author_tag, body, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      dateKst,
      candidate.quoteKey,
      candidate.kind,
      candidate.entryId,
      candidate.reason,
      candidate.exhausted ? 1 : 0,
      candidate.titleKo,
      candidate.subText,
      candidate.authorId,
      candidate.authorTag,
      candidate.body,
      new Date().toISOString()
    )
    .run();

  const saved = await env.DB.prepare(`SELECT ${PICK_COLUMNS} FROM daily_picks WHERE pick_date = ?`)
    .bind(dateKst)
    .first();
  return saved ? rowToPick(saved) : candidate;
}

/** 아직 푸시로 나가지 않은 사용자 글이 몇 장인지 */
async function entryCounts(env) {
  const totalRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM entries").first();
  const unshownRow = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM entries WHERE id NOT IN (SELECT entry_id FROM push_log WHERE is_test = 0 AND entry_id IS NOT NULL)"
  ).first();
  const totalEntriesCount = Number(totalRow && totalRow.c ? totalRow.c : 0);
  const unshownEntriesCount = Number(unshownRow && unshownRow.c ? unshownRow.c : 0);
  return {
    totalEntriesCount,
    unshownEntriesCount,
    shownEntriesCount: Math.max(0, totalEntriesCount - unshownEntriesCount),
    exhausted: unshownEntriesCount === 0,
  };
}

/** 알림 payload: 제목·본문에 오늘(KST) 날짜, 다 돌았으면 아래 한 줄 안내 */
function buildDailyPushPayload(pick, dateKst) {
  const dateInfo = formatKstDate(dateKst);
  return {
    title: dateInfo.title,
    body: pick.body,
    footer: pick.exhausted ? EXHAUSTED_FOOTER : "",
    date: dateKst,
    dateLabel: dateInfo.monthDay,
    tag: "daily-quote",
    url: "./",
    kind: pick.kind,
    quoteKey: pick.quoteKey,
    entryId: pick.entryId == null ? null : Number(pick.entryId),
    reason: pick.reason,
    exhausted: !!pick.exhausted,
  };
}

async function recordPushSent(env, endpoint, dateKst, pick, { isTest = false } = {}) {
  await env.DB.prepare(
    "INSERT INTO push_log (endpoint, entry_id, quote_key, kind, sent_date, sent_at, is_test) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      endpoint,
      pick.entryId == null ? null : Number(pick.entryId),
      pick.quoteKey || "",
      pick.kind || "",
      dateKst,
      new Date().toISOString(),
      isTest ? 1 : 0
    )
    .run();
  if (!isTest) {
    await env.DB.prepare("UPDATE push_subscriptions SET last_sent_date = ? WHERE endpoint = ?")
      .bind(dateKst, endpoint)
      .run();
  }
}

/** Cron: 지금 15분 칸(KST)과 notify_time 이 같고 오늘 아직 안 보낸 구독자에게 오늘의 한 장을 보낸다 */
async function runDailyPush(env, nowMs = Date.now()) {
  await ensurePushSchema(env);
  const now = kstParts(nowMs);
  const totalRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").first();
  const total = Number(totalRow && totalRow.c ? totalRow.c : 0);
  const dueRes = await env.DB.prepare(
    "SELECT endpoint, p256dh, auth, notify_time, last_sent_date FROM push_subscriptions " +
      "WHERE notify_time = ? AND (last_sent_date IS NULL OR last_sent_date != ?)"
  )
    .bind(now.bucket, now.date)
    .all();
  const due = dueRes.results || [];

  const result = {
    date: now.date,
    bucket: now.bucket,
    total,
    due: due.length,
    sent: 0,
    removed: 0,
    failed: 0,
    quoteKey: null,
    reason: null,
  };
  if (!due.length) return result;

  const pick = await resolveDailyPick(env, now.date, { persist: true });
  const payloadObj = buildDailyPushPayload(pick, now.date);
  const payload = encodeUtf8(JSON.stringify(payloadObj));
  const keys = await getVapidKeys(env);
  result.quoteKey = pick.quoteKey;
  result.reason = pick.reason;

  for (const sub of due) {
    try {
      const status = await sendWebPush(sub, payload, keys);
      if (status === 404 || status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
          .bind(sub.endpoint)
          .run();
        result.removed++;
      } else if (status >= 200 && status < 300) {
        await recordPushSent(env, sub.endpoint, now.date, pick, { isTest: false });
        result.sent++;
      } else {
        result.failed++;
      }
    } catch (err) {
      console.log("push failed", sub.endpoint, err && err.message);
      result.failed++;
    }
  }

  console.log("daily push", JSON.stringify(result));
  return result;
}

// ---------- 라우터 ----------

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (method === "GET" && (path === "/" || path === "/api")) {
    return json({
      ok: true,
      service: SERVICE,
      health: "/api/health",
      pushCron: `${PUSH_CRON_UTC} UTC (15분마다 · 사람별 notify_time KST)`,
    });
  }

  if (method === "GET" && path === "/api/health") {
    let dbOk = true;
    let members = 0;
    let entries = 0;
    let pushSubscriptions = 0;
    let unshownEntriesCount = 0;
    let exhausted = false;
    try {
      await ensurePushSchema(env);
      members = Number((await env.DB.prepare("SELECT COUNT(*) AS c FROM members").first()).c || 0);
      entries = Number((await env.DB.prepare("SELECT COUNT(*) AS c FROM entries").first()).c || 0);
      pushSubscriptions = Number(
        (await env.DB.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").first()).c || 0
      );
      unshownEntriesCount = Number(
        (
          await env.DB.prepare(
            "SELECT COUNT(*) AS c FROM entries WHERE id NOT IN (SELECT entry_id FROM push_log WHERE is_test = 0 AND entry_id IS NOT NULL)"
          ).first()
        ).c || 0
      );
      exhausted = unshownEntriesCount === 0;
    } catch (err) {
      dbOk = false;
    }
    return json({
      ok: dbOk,
      service: SERVICE,
      time: new Date().toISOString(),
      db: dbOk,
      members,
      entries,
      pushSubscriptions,
      pushCronUtc: PUSH_CRON_UTC,
      pushMode: PUSH_MODE,
      defaultNotifyTime: DEFAULT_NOTIFY_TIME,
      totalEntriesCount: entries,
      unshownEntriesCount,
      exhausted,
    });
  }

  if (method === "GET" && (path === "/api/load" || path === "/api/state")) {
    const snap = await readSnapshot(env);
    return json({ ok: true, ...snap });
  }

  if (method === "POST" && path === "/api/entries") {
    const body = await safeJson(request);
    const entry = normalizeEntry(body);
    if (entry.error) return json({ ok: false, error: entry.error }, 400);

    await env.DB.prepare(
      "INSERT INTO entries (kind, author_id, title_ko, sub_text, lines_json, story, source_url, art, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        entry.kind,
        entry.authorId,
        entry.titleKo,
        entry.subText,
        JSON.stringify(entry.lines),
        entry.story,
        entry.sourceUrl,
        entry.art,
        kstDateString()
      )
      .run();

    const snap = await readSnapshot(env);
    return json({ ok: true, ...snap });
  }

  const entryMatch = path.match(/^\/api\/entries\/(\d+)$/);
  if (entryMatch) {
    const entryId = Number(entryMatch[1]);

    if (method === "PUT") {
      const body = await safeJson(request);
      const entry = normalizeEntry(body);
      if (entry.error) return json({ ok: false, error: entry.error }, 400);

      await env.DB.prepare(
        "UPDATE entries SET kind = ?, author_id = ?, title_ko = ?, sub_text = ?, lines_json = ?, story = ?, source_url = ?, art = ? " +
          "WHERE id = ?"
      )
        .bind(
          entry.kind,
          entry.authorId,
          entry.titleKo,
          entry.subText,
          JSON.stringify(entry.lines),
          entry.story,
          entry.sourceUrl,
          entry.art,
          entryId
        )
        .run();

      const snap = await readSnapshot(env);
      return json({ ok: true, ...snap });
    }

    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(entryId).run();
      await env.DB.prepare("DELETE FROM likes WHERE entry_key = ?").bind(`u_${entryId}`).run();
      const snap = await readSnapshot(env);
      return json({ ok: true, ...snap });
    }
  }

  if (method === "POST" && path === "/api/members/update") {
    const body = await safeJson(request);
    const memberId = String(body.id == null ? "" : body.id).trim().slice(0, 40);
    const name = String(body.name == null ? "" : body.name).trim().slice(0, 30);
    let tag = String(body.tag == null ? "" : body.tag).trim().slice(0, 16);
    if (!memberId || !name) return json({ ok: false, error: "이름을 입력해 주세요." }, 400);
    if (!tag) tag = name.slice(0, 4);

    const existing = await env.DB.prepare("SELECT id FROM members WHERE id = ?").bind(memberId).first();
    if (existing) {
      await env.DB.prepare("UPDATE members SET name = ?, tag = ? WHERE id = ?")
        .bind(name, tag, memberId)
        .run();
    } else {
      const maxRow = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 5) AS m FROM members").first();
      await env.DB.prepare("INSERT INTO members (id, name, tag, sort_order) VALUES (?, ?, ?, ?)")
        .bind(memberId, name, tag, Number(maxRow && maxRow.m ? maxRow.m : 5) + 1)
        .run();
    }

    const snap = await readSnapshot(env);
    return json({ ok: true, ...snap });
  }

  if (method === "POST" && path === "/api/likes/toggle") {
    const body = await safeJson(request);
    const entryKey = String(body.entryKey == null ? "" : body.entryKey).trim().slice(0, 60);
    if (!entryKey) return json({ ok: false, error: "missing entryKey" }, 400);

    const userKey =
      String(request.headers.get("X-User") || body.userKey || "anon").trim().slice(0, 80) || "anon";

    const row = await env.DB.prepare(
      "SELECT 1 AS x FROM likes WHERE entry_key = ? AND user_key = ?"
    )
      .bind(entryKey, userKey)
      .first();

    let liked;
    if (row) {
      await env.DB.prepare("DELETE FROM likes WHERE entry_key = ? AND user_key = ?")
        .bind(entryKey, userKey)
        .run();
      liked = false;
    } else {
      await env.DB.prepare("INSERT OR IGNORE INTO likes (entry_key, user_key) VALUES (?, ?)")
        .bind(entryKey, userKey)
        .run();
      liked = true;
    }

    const snap = await readSnapshot(env);
    return json({ ok: true, liked, ...snap });
  }

  // ----- Web Push -----

  if (method === "GET" && path === "/api/push/public-key") {
    const keys = await getVapidKeys(env);
    return json({
      ok: true,
      publicKey: keys.publicKey,
      pushCronUtc: PUSH_CRON_UTC,
      pushMode: PUSH_MODE,
      defaultNotifyTime: DEFAULT_NOTIFY_TIME,
      pushTimeKst: DEFAULT_NOTIFY_TIME,
    });
  }

  if (method === "POST" && path === "/api/push/subscribe") {
    const body = await safeJson(request);
    const sub = body.subscription && typeof body.subscription === "object" ? body.subscription : body;
    const endpoint = typeof sub.endpoint === "string" ? sub.endpoint.trim() : "";
    const keys = sub.keys && typeof sub.keys === "object" ? sub.keys : {};
    const p256dh = typeof keys.p256dh === "string" ? keys.p256dh.trim() : "";
    const auth = typeof keys.auth === "string" ? keys.auth.trim() : "";

    if (!endpoint.startsWith("https://") || !p256dh || !auth) {
      return json({ ok: false, error: "invalid subscription" }, 400);
    }
    if (endpoint.length > 800 || p256dh.length > 200 || auth.length > 100) {
      return json({ ok: false, error: "invalid subscription" }, 400);
    }

    const userKey =
      String(body.userKey || request.headers.get("X-User") || "anon").trim().slice(0, 80) || "anon";

    await ensurePushSchema(env);
    const rawTime = body.notifyTime;
    const hasTime = rawTime != null && String(rawTime).trim() !== "";
    const normalizedTime = hasTime ? normalizeNotifyTime(rawTime) : null;
    if (hasTime && !normalizedTime) {
      return json({ ok: false, error: "알림 시간은 HH:MM 형식이어야 해요." }, 400);
    }
    const existing = await env.DB.prepare(
      "SELECT notify_time, author_id FROM push_subscriptions WHERE endpoint = ?"
    )
      .bind(endpoint)
      .first();
    const notifyTime = normalizedTime || (existing && existing.notify_time) || DEFAULT_NOTIFY_TIME;
    const rawAuthor = body.authorId == null ? "" : String(body.authorId).trim().slice(0, 40);
    const authorId = rawAuthor || (existing && existing.author_id) || "anon";

    await env.DB.prepare(
      "INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_key, created_at, notify_time, author_id) VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_key = excluded.user_key, notify_time = excluded.notify_time, author_id = excluded.author_id"
    )
      .bind(endpoint, p256dh, auth, userKey, new Date().toISOString(), notifyTime, authorId)
      .run();

    const count = await env.DB.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").first();
    return json({ ok: true, count: Number(count && count.c ? count.c : 0), notifyTime });
  }

  if (method === "POST" && path === "/api/push/settings") {
    const body = await safeJson(request);
    const endpoint = String(
      body.endpoint || (body.subscription && body.subscription.endpoint) || ""
    ).trim();
    if (!endpoint) return json({ ok: false, error: "missing endpoint" }, 400);

    const notifyTime = normalizeNotifyTime(body.notifyTime);
    if (!notifyTime) return json({ ok: false, error: "알림 시간은 HH:MM 형식이어야 해요." }, 400);

    await ensurePushSchema(env);
    const existing = await env.DB.prepare("SELECT endpoint FROM push_subscriptions WHERE endpoint = ?")
      .bind(endpoint)
      .first();
    if (!existing) {
      return json({ ok: false, error: "알림 구독을 찾을 수 없어요. 알림을 먼저 켜 주세요." }, 404);
    }

    await env.DB.prepare("UPDATE push_subscriptions SET notify_time = ? WHERE endpoint = ?")
      .bind(notifyTime, endpoint)
      .run();
    if (body.authorId != null && String(body.authorId).trim()) {
      await env.DB.prepare("UPDATE push_subscriptions SET author_id = ? WHERE endpoint = ?")
        .bind(String(body.authorId).trim().slice(0, 40), endpoint)
        .run();
    }
    return json({ ok: true, notifyTime });
  }

  if (method === "GET" && path === "/api/push/preview") {
    await ensurePushSchema(env);
    const todayKst = kstParts().date;
    const dateParam = String(url.searchParams.get("date") || "").trim();
    const dateKst = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayKst;
    const endpoint = String(url.searchParams.get("endpoint") || "").trim();

    let subscribed = false;
    let notifyTime = null;
    if (endpoint) {
      const subRow = await env.DB.prepare(
        "SELECT notify_time FROM push_subscriptions WHERE endpoint = ?"
      )
        .bind(endpoint)
        .first();
      if (subRow) {
        subscribed = true;
        notifyTime = subRow.notify_time || DEFAULT_NOTIFY_TIME;
      }
    }

    const pick = await resolveDailyPick(env, dateKst, { persist: false });
    const counts = await entryCounts(env);
    const dateInfo = formatKstDate(dateKst);
    const payload = buildDailyPushPayload(pick, dateKst);

    return json({
      ok: true,
      date: dateKst,
      dateLabel: dateInfo.monthDay,
      dateFull: dateInfo.full,
      weekday: dateInfo.weekday,
      title: payload.title,
      body: payload.body,
      footer: pick.exhausted ? EXHAUSTED_FOOTER : "",
      exhausted: counts.exhausted,
      pickExhausted: !!pick.exhausted,
      reason: pick.reason,
      kind: pick.kind,
      quoteKey: pick.quoteKey,
      entryId: pick.entryId == null ? null : Number(pick.entryId),
      entry:
        pick.kind === "user"
          ? {
              id: pick.entryId,
              authorId: pick.authorId,
              authorTag: pick.authorTag,
              titleKo: pick.titleKo,
              subText: pick.subText,
              createdAt: pick.createdAt,
            }
          : null,
      totalEntriesCount: counts.totalEntriesCount,
      unshownEntriesCount: counts.unshownEntriesCount,
      shownEntriesCount: counts.shownEntriesCount,
      subscribed,
      notifyTime: notifyTime || undefined,
    });
  }

  if (method === "POST" && path === "/api/push/test") {
    const body = await safeJson(request);
    const endpoint = String(
      body.endpoint || (body.subscription && body.subscription.endpoint) || ""
    ).trim();
    if (!endpoint) return json({ ok: false, error: "missing endpoint" }, 400);

    await ensurePushSchema(env);
    const sub = await env.DB.prepare(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ?"
    )
      .bind(endpoint)
      .first();
    if (!sub) {
      return json({ ok: false, error: "알림 구독을 찾을 수 없어요. 알림을 먼저 켜 주세요." }, 404);
    }

    const todayKst = kstParts().date;
    const pick = await resolveDailyPick(env, todayKst, { persist: false });
    const payloadObj = buildDailyPushPayload(pick, todayKst);
    const keys = await getVapidKeys(env);

    let status = 0;
    try {
      status = await sendWebPush(sub, encodeUtf8(JSON.stringify(payloadObj)), keys);
    } catch (err) {
      console.log("test push failed", err && err.message);
      return json({ ok: false, error: "테스트 알림을 보내지 못했어요." }, 502);
    }
    if (status === 404 || status === 410) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
      return json(
        { ok: false, error: "이 기기의 알림 구독이 만료됐어요. 알림을 다시 켜 주세요." },
        410
      );
    }
    if (!(status >= 200 && status < 300)) {
      return json({ ok: false, error: `알림 서버가 응답하지 않아요 (${status})` }, 502);
    }

    await recordPushSent(env, endpoint, todayKst, pick, { isTest: true });
    return json({ ok: true, sent: true, status, preview: payloadObj });
  }

  if (method === "POST" && path === "/api/push/unsubscribe") {
    const body = await safeJson(request);
    const endpoint = String(
      body.endpoint || (body.subscription && body.subscription.endpoint) || ""
    ).trim();
    if (!endpoint) return json({ ok: false, error: "missing endpoint" }, 400);

    await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
    const count = await env.DB.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").first();
    return json({ ok: true, count: Number(count && count.c ? count.c : 0) });
  }

  return json({ ok: false, error: "not found" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      console.log("worker error", err && err.stack ? err.stack : err);
      return json({ ok: false, error: "서버 오류가 발생했어요." }, 500);
    }
  },

  async scheduled(controller, env, ctx) {
    // Cron: 매시 00·15·30·45분 UTC → 구독자별 notify_time(KST) 칸에 발송
    const nowMs =
      controller && typeof controller.scheduledTime === "number" ? controller.scheduledTime : Date.now();
    ctx.waitUntil(runDailyPush(env, nowMs));
  },
};

export const __internal = {
  encryptPushPayload,
  createVapidJwt,
  getVapidKeys,
  readSnapshot,
  handleRequest,
  runDailyPush,
  buildDailyPushPayload,
  b64urlToBytes,
  bytesToB64url,
  kstParts,
  formatKstDate,
  normalizeNotifyTime,
  selectNextPick,
  resolveDailyPick,
  entryCounts,
  loadPickContext,
  recordPushSent,
  ensurePushSchema,
  resetSchemaCache: () => {
    __schemaReady = false;
  },
  BUILTIN_QUOTES,
  EXHAUSTED_FOOTER,
  DEFAULT_NOTIFY_TIME,
  PUSH_CRON_UTC,
  PUSH_MODE,
};
