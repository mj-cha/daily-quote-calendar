/**
 * 우리들의 다정한 명언일력 — Cloudflare Worker API
 *
 * - D1 바인딩: DB
 * - Cron Trigger: "0 21 * * *" (UTC) = 매일 06:00 KST 아침 Web Push 알림
 * - VAPID 키는 첫 요청 때 자동 생성해 D1 settings 테이블에 보관합니다(별도 시크릿 설정 불필요).
 *
 * 라우트
 *   GET    /api/health
 *   GET    /api/load            GET /api/state
 *   POST   /api/entries         PUT /api/entries/:id       DELETE /api/entries/:id
 *   POST   /api/members/update
 *   POST   /api/likes/toggle
 *   GET    /api/push/public-key POST /api/push/subscribe   POST /api/push/unsubscribe
 */

const SERVICE = "daily-quote-api";
const VAPID_SUBJECT = "https://github.com/mj-cha";
const PUSH_CRON_UTC = "0 21 * * *"; // 매일 06:00 KST
const PUSH_TIME_KST = "매일 아침 06:00";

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

function buildDailyPushPayload() {
  // 매일 아침 06:00 KST — 짧고 다정하게 한 줄
  return encodeUtf8(
    JSON.stringify({
      title: "우리들의 다정한 명언일력",
      body: "오늘의 한 장이 도착했어요 ☀️",
      tag: "daily-quote",
      url: "./",
    })
  );
}

async function runDailyPush(env) {
  const subsRes = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all();
  const subs = subsRes.results || [];
  if (!subs.length) return { total: 0, sent: 0, removed: 0, failed: 0 };

  const keys = await getVapidKeys(env);
  const payload = buildDailyPushPayload();

  let sent = 0;
  let removed = 0;
  let failed = 0;

  for (const sub of subs) {
    try {
      const status = await sendWebPush(sub, payload, keys);
      if (status === 404 || status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
          .bind(sub.endpoint)
          .run();
        removed++;
      } else if (status >= 200 && status < 300) {
        sent++;
      } else {
        failed++;
      }
    } catch (err) {
      console.log("push failed", sub.endpoint, err && err.message);
      failed++;
    }
  }

  console.log("daily push", JSON.stringify({ total: subs.length, sent, removed, failed }));
  return { total: subs.length, sent, removed, failed };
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
      pushCron: `${PUSH_CRON_UTC} UTC (${PUSH_TIME_KST} KST)`,
    });
  }

  if (method === "GET" && path === "/api/health") {
    let dbOk = true;
    let members = 0;
    let entries = 0;
    let pushSubscriptions = 0;
    try {
      members = Number((await env.DB.prepare("SELECT COUNT(*) AS c FROM members").first()).c || 0);
      entries = Number((await env.DB.prepare("SELECT COUNT(*) AS c FROM entries").first()).c || 0);
      pushSubscriptions = Number(
        (await env.DB.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").first()).c || 0
      );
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
      pushTimeKst: "06:00",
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
    return json({ ok: true, publicKey: keys.publicKey, pushTimeKst: "06:00" });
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

    await env.DB.prepare(
      "INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_key, created_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_key = excluded.user_key"
    )
      .bind(endpoint, p256dh, auth, userKey, new Date().toISOString())
      .run();

    const count = await env.DB.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").first();
    return json({ ok: true, count: Number(count && count.c ? count.c : 0) });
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
    // Cron: 0 21 * * * UTC = 매일 06:00 KST
    ctx.waitUntil(runDailyPush(env));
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
};
