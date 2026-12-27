async () => {
  const results = [];
  const check = (name, cond, extra) =>
    results.push({ name, pass: !!cond, extra: extra === undefined ? "" : String(extra) });
  const I = window.__internal;

  // ---------- fake D1 ----------
  function makeDb(seed = {}) {
    const s = {
      members: (seed.members || [
        { id: "mj", name: "차명진", tag: "MJ", sort_order: 1 },
        { id: "jewook", name: "백제욱", tag: "제욱", sort_order: 2 },
        { id: "soyeon", name: "이소연", tag: "소연", sort_order: 3 },
      ]).map((m) => Object.assign({}, m)),
      entries: [],
      likes: [],
      subs: [],
      settings: {},
      pushLog: [],
      picks: {},
      nextEntryId: 1,
      nextLogId: 1,
    };
    for (const e of seed.entries || []) {
      s.entries.push(
        Object.assign(
          {
            kind: "quote",
            author_id: "mj",
            title_ko: "",
            sub_text: "",
            lines_json: "[]",
            story: "",
            source_url: "",
            art: "",
            created_at: "2026-12-27",
          },
          e
        )
      );
    }
    s.nextEntryId = Math.max(0, ...s.entries.map((e) => Number(e.id))) + 1;
    for (const sub of seed.subs || []) {
      s.subs.push(
        Object.assign(
          { user_key: "anon", created_at: "2026-12-27T00:00:00.000Z", notify_time: "06:00", last_sent_date: null, author_id: "anon" },
          sub
        )
      );
    }

    const shownEntryIds = () =>
      new Set(s.pushLog.filter((l) => !l.is_test && l.entry_id != null).map((l) => Number(l.entry_id)));
    const nonTestLogs = () => s.pushLog.filter((l) => !l.is_test);

    function first(q, a) {
      if (q === "SELECT COUNT(*) AS c FROM members") return { c: s.members.length };
      if (q === "SELECT COUNT(*) AS c FROM entries") return { c: s.entries.length };
      if (q === "SELECT COUNT(*) AS c FROM push_subscriptions") return { c: s.subs.length };
      if (q.startsWith("SELECT COUNT(*) AS c FROM entries WHERE id NOT IN")) {
        const shown = shownEntryIds();
        return { c: s.entries.filter((e) => !shown.has(Number(e.id))).length };
      }
      if (q === "SELECT id FROM members WHERE id = ?") return s.members.find((m) => m.id === a[0]) || null;
      if (q === "SELECT COALESCE(MAX(sort_order), 5) AS m FROM members")
        return { m: Math.max(5, ...s.members.map((m) => m.sort_order)) };
      if (q === "SELECT 1 AS x FROM likes WHERE entry_key = ? AND user_key = ?")
        return s.likes.some((l) => l.entry_key === a[0] && l.user_key === a[1]) ? { x: 1 } : null;
      if (q === "SELECT value FROM settings WHERE key = 'vapid'")
        return s.settings.vapid ? { value: s.settings.vapid } : null;
      if (q === "SELECT notify_time, author_id FROM push_subscriptions WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[0]);
        return sub ? { notify_time: sub.notify_time, author_id: sub.author_id } : null;
      }
      if (q === "SELECT notify_time FROM push_subscriptions WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[0]);
        return sub ? { notify_time: sub.notify_time } : null;
      }
      if (q === "SELECT endpoint FROM push_subscriptions WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[0]);
        return sub ? { endpoint: sub.endpoint } : null;
      }
      if (q === "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[0]);
        return sub ? { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth } : null;
      }
      if (q === "SELECT entry_id FROM push_log WHERE is_test = 0 AND entry_id IS NOT NULL ORDER BY id DESC LIMIT 1") {
        const logs = nonTestLogs().filter((l) => l.entry_id != null);
        return logs.length ? { entry_id: logs[logs.length - 1].entry_id } : null;
      }
      if (
        q ===
        "SELECT quote_key FROM push_log WHERE is_test = 0 AND quote_key IS NOT NULL AND entry_id IS NULL ORDER BY id DESC LIMIT 1"
      ) {
        const logs = nonTestLogs().filter((l) => l.quote_key != null && l.entry_id == null);
        return logs.length ? { quote_key: logs[logs.length - 1].quote_key } : null;
      }
      if (q.startsWith("SELECT pick_date, quote_key, kind, entry_id, reason, exhausted") && q.includes("FROM daily_picks WHERE pick_date = ?")) {
        const row = s.picks[a[0]];
        return row ? Object.assign({}, row) : null;
      }
      throw new Error("unmocked first: " + q);
    }

    function all(q, a) {
      if (q === "SELECT id, name, tag FROM members ORDER BY sort_order, id")
        return s.members
          .slice()
          .sort((x, y) => x.sort_order - y.sort_order)
          .map((m) => ({ id: m.id, name: m.name, tag: m.tag }));
      if (q === "SELECT id, kind, author_id, title_ko, sub_text, lines_json, story, source_url, art, created_at FROM entries ORDER BY id DESC LIMIT 200")
        return s.entries.slice().sort((x, y) => y.id - x.id).map((e) => Object.assign({}, e));
      if (q === "SELECT id, kind, author_id, title_ko, sub_text, created_at FROM entries ORDER BY id DESC LIMIT 200")
        return s.entries
          .slice()
          .sort((x, y) => y.id - x.id)
          .map((e) => ({
            id: e.id,
            kind: e.kind,
            author_id: e.author_id,
            title_ko: e.title_ko,
            sub_text: e.sub_text,
            created_at: e.created_at,
          }));
      if (q === "SELECT entry_key, COUNT(*) AS cnt FROM likes GROUP BY entry_key") {
        const m = {};
        for (const l of s.likes) m[l.entry_key] = (m[l.entry_key] || 0) + 1;
        return Object.keys(m).map((k) => ({ entry_key: k, cnt: m[k] }));
      }
      if (
        q ===
        "SELECT endpoint, p256dh, auth, notify_time, last_sent_date FROM push_subscriptions WHERE notify_time = ? AND (last_sent_date IS NULL OR last_sent_date != ?)"
      )
        return s.subs
          .filter((x) => x.notify_time === a[0] && (x.last_sent_date == null || x.last_sent_date !== a[1]))
          .map((x) => ({
            endpoint: x.endpoint,
            p256dh: x.p256dh,
            auth: x.auth,
            notify_time: x.notify_time,
            last_sent_date: x.last_sent_date,
          }));
      if (q === "SELECT DISTINCT entry_id FROM push_log WHERE is_test = 0 AND entry_id IS NOT NULL")
        return Array.from(shownEntryIds()).map((id) => ({ entry_id: id }));
      if (q === "SELECT DISTINCT quote_key FROM push_log WHERE is_test = 0 AND quote_key IS NOT NULL AND entry_id IS NULL") {
        const set = new Set(nonTestLogs().filter((l) => l.quote_key != null && l.entry_id == null).map((l) => l.quote_key));
        return Array.from(set).map((k) => ({ quote_key: k }));
      }
      if (q === "PRAGMA table_info(push_subscriptions)")
        return ["endpoint", "p256dh", "auth", "user_key", "created_at", "notify_time", "last_sent_date", "author_id"].map(
          (name) => ({ name })
        );
      throw new Error("unmocked all: " + q);
    }

    function run(q, a) {
      if (q.startsWith("CREATE TABLE") || q.startsWith("CREATE INDEX")) return { meta: { changes: 0 } };
      if (q.startsWith("ALTER TABLE push_subscriptions ADD COLUMN")) return { meta: { changes: 0 } };
      if (q === "INSERT OR IGNORE INTO members (id, name, tag, sort_order) VALUES (?, ?, ?, ?)") {
        if (!s.members.some((m) => m.id === a[0])) s.members.push({ id: a[0], name: a[1], tag: a[2], sort_order: a[3] });
        return { meta: { changes: 1 } };
      }
      if (q.startsWith("INSERT INTO entries (kind, author_id")) {
        const id = s.nextEntryId++;
        s.entries.push({
          id,
          kind: a[0],
          author_id: a[1],
          title_ko: a[2],
          sub_text: a[3],
          lines_json: a[4],
          story: a[5],
          source_url: a[6],
          art: a[7],
          created_at: a[8],
        });
        return { meta: { changes: 1, last_row_id: id } };
      }
      if (q.startsWith("UPDATE entries SET")) {
        const e = s.entries.find((x) => x.id === a[8]);
        if (e)
          Object.assign(e, {
            kind: a[0],
            author_id: a[1],
            title_ko: a[2],
            sub_text: a[3],
            lines_json: a[4],
            story: a[5],
            source_url: a[6],
            art: a[7],
          });
        return { meta: { changes: e ? 1 : 0 } };
      }
      if (q === "DELETE FROM entries WHERE id = ?") {
        const n = s.entries.length;
        s.entries = s.entries.filter((x) => x.id !== a[0]);
        return { meta: { changes: n - s.entries.length } };
      }
      if (q === "DELETE FROM likes WHERE entry_key = ? AND user_key = ?") {
        s.likes = s.likes.filter((l) => !(l.entry_key === a[0] && l.user_key === a[1]));
        return { meta: { changes: 1 } };
      }
      if (q === "DELETE FROM likes WHERE entry_key = ?") {
        s.likes = s.likes.filter((l) => l.entry_key !== a[0]);
        return { meta: { changes: 1 } };
      }
      if (q === "INSERT OR IGNORE INTO likes (entry_key, user_key) VALUES (?, ?)") {
        if (!s.likes.some((l) => l.entry_key === a[0] && l.user_key === a[1])) s.likes.push({ entry_key: a[0], user_key: a[1] });
        return { meta: { changes: 1 } };
      }
      if (q === "UPDATE members SET name = ?, tag = ? WHERE id = ?") {
        const m = s.members.find((x) => x.id === a[2]);
        if (m) {
          m.name = a[0];
          m.tag = a[1];
        }
        return { meta: { changes: 1 } };
      }
      if (q === "INSERT INTO members (id, name, tag, sort_order) VALUES (?, ?, ?, ?)") {
        s.members.push({ id: a[0], name: a[1], tag: a[2], sort_order: a[3] });
        return { meta: { changes: 1 } };
      }
      if (q === "INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid', ?)") {
        if (!s.settings.vapid) s.settings.vapid = a[0];
        return { meta: { changes: 1 } };
      }
      if (q.startsWith("INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_key, created_at, notify_time, author_id)")) {
        const row = {
          endpoint: a[0],
          p256dh: a[1],
          auth: a[2],
          user_key: a[3],
          created_at: a[4],
          notify_time: a[5],
          author_id: a[6],
        };
        const prev = s.subs.find((x) => x.endpoint === a[0]);
        if (prev) Object.assign(prev, row);
        else s.subs.push(Object.assign({ last_sent_date: null }, row));
        return { meta: { changes: 1 } };
      }
      if (q === "UPDATE push_subscriptions SET notify_time = ? WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[1]);
        if (sub) sub.notify_time = a[0];
        return { meta: { changes: sub ? 1 : 0 } };
      }
      if (q === "UPDATE push_subscriptions SET author_id = ? WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[1]);
        if (sub) sub.author_id = a[0];
        return { meta: { changes: sub ? 1 : 0 } };
      }
      if (q === "UPDATE push_subscriptions SET last_sent_date = ? WHERE endpoint = ?") {
        const sub = s.subs.find((x) => x.endpoint === a[1]);
        if (sub) sub.last_sent_date = a[0];
        return { meta: { changes: sub ? 1 : 0 } };
      }
      if (q === "DELETE FROM push_subscriptions WHERE endpoint = ?") {
        const n = s.subs.length;
        s.subs = s.subs.filter((x) => x.endpoint !== a[0]);
        return { meta: { changes: n - s.subs.length } };
      }
      if (q.startsWith("INSERT INTO push_log (endpoint, entry_id, quote_key, kind, sent_date, sent_at, is_test)")) {
        s.pushLog.push({
          id: s.nextLogId++,
          endpoint: a[0],
          entry_id: a[1],
          quote_key: a[2],
          kind: a[3],
          sent_date: a[4],
          sent_at: a[5],
          is_test: a[6],
        });
        return { meta: { changes: 1 } };
      }
      if (q.startsWith("INSERT OR IGNORE INTO daily_picks")) {
        if (!s.picks[a[0]]) {
          s.picks[a[0]] = {
            pick_date: a[0],
            quote_key: a[1],
            kind: a[2],
            entry_id: a[3],
            reason: a[4],
            exhausted: a[5],
            title_ko: a[6],
            sub_text: a[7],
            author_id: a[8],
            author_tag: a[9],
            body: a[10],
            created_at: a[11],
          };
        }
        return { meta: { changes: 1 } };
      }
      throw new Error("unmocked run: " + q);
    }

    return {
      state: s,
      prepare(sql) {
        const q = sql.replace(/\s+/g, " ").trim();
        let args = [];
        const st = {
          bind(...v) {
            args = v;
            return st;
          },
          async first() {
            return first(q, args);
          },
          async all() {
            return { results: all(q, args) };
          },
          async run() {
            return run(q, args);
          },
        };
        return st;
      },
      async batch(stmts) {
        for (const st of stmts) await st.run();
        return [];
      },
    };
  }

  // Web Push 암호화에 쓸 진짜 P-256 공개키·auth 시크릿 (구독자 모형 데이터용)
  const ecdhKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const UA_PUB = I.bytesToB64url(new Uint8Array(await crypto.subtle.exportKey("raw", ecdhKp.publicKey)));
  const UA_AUTH = I.bytesToB64url(crypto.getRandomValues(new Uint8Array(16)));

  function req(path, options = {}) {
    const { method = "GET", body } = options;
    return new Request("https://daily-quote.test" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function jsonOf(res) {
    return res.json();
  }

  // real fetch 보관 후 가짜로 교체 (Web Push 발송만 잡는다)
  const realFetch = window.fetch;
  function stubPushFetch(statuses = {}) {
    const calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: opts && opts.method, headers: opts && opts.headers });
      const st = statuses[String(url)] || 201;
      return { status: st, ok: st >= 200 && st < 300 };
    };
    return calls;
  }
  function restoreFetch() {
    window.fetch = realFetch;
  }

  try {
    // ---------- 1. KST·15분 칸·날짜 ----------
    const p1 = I.kstParts(Date.parse("2026-12-27T21:00:00Z"));
    check("KST 06:00 bucket = 06:00", p1.date === "2026-12-28" && p1.time === "06:00" && p1.bucket === "06:00", JSON.stringify(p1));
    check("KST 06:22 → bucket 06:15", I.kstParts(Date.parse("2026-12-27T21:22:00Z")).bucket === "06:15");
    check("KST 23:59 → bucket 23:45", I.kstParts(Date.parse("2026-12-27T14:59:00Z")).bucket === "23:45");
    check("KST date rollover (15:00Z → next day 00:00)", I.kstParts(Date.parse("2026-12-27T15:00:00Z")).date === "2026-12-28");
    check("weekday: 2026-12-28 is 월", I.kstParts(Date.parse("2026-12-27T21:00:00Z")).weekday === "월");

    const d1 = I.formatKstDate("2026-12-28");
    check("today label 12월 28일 (월)", d1.monthDay === "12월 28일 (월)", d1.monthDay);
    check("title has date", d1.title === "12월 28일 (월) · 오늘의 한 장", d1.title);
    const d2 = I.formatKstDate("2026-12-27");
    check("today label 12월 27일 (일)", d2.monthDay === "12월 27일 (일)", d2.monthDay);

    check("normalize 7:30 → 07:30", I.normalizeNotifyTime("7:30") === "07:30");
    check("normalize 07:22 → 07:15", I.normalizeNotifyTime("07:22") === "07:15");
    check("normalize 23:59 → 23:45", I.normalizeNotifyTime("23:59") === "23:45");
    check("normalize invalid → null", I.normalizeNotifyTime("24:00") === null && I.normalizeNotifyTime("abc") === null && I.normalizeNotifyTime("") === null);
    check("builtin quotes 30", I.BUILTIN_QUOTES.length === 30, I.BUILTIN_QUOTES.length);
    check("cron */15 + pushMode", I.PUSH_CRON_UTC === "*/15 * * * *" && I.PUSH_MODE === "per-user-time");

    // ---------- 2. selectNextPick ----------
    const members = [
      { id: "mj", name: "차명진", tag: "MJ" },
      { id: "jewook", name: "백제욱", tag: "제욱" },
    ];
    const entries = [
      { id: 1, authorId: "mj", titleKo: "하나", subText: "", createdAt: "2026-12-27" },
      { id: 2, authorId: "jewook", titleKo: "둘", subText: "", createdAt: "2026-12-27" },
      { id: 3, authorId: "mj", titleKo: "셋", subText: "", createdAt: "2026-12-27" },
    ];
    const base = { members, builtinQuotes: I.BUILTIN_QUOTES, random: () => 0 };

    const a1 = I.selectNextPick(Object.assign({}, base, { entries, shownEntryIds: new Set() }));
    check("unshown → newest first (id 3)", a1.entryId === 3 && a1.reason === "new" && a1.exhausted === false, JSON.stringify(a1));
    check("body has author tag", a1.body === "“셋” — MJ 추천", a1.body);
    check("quoteKey u_3", a1.quoteKey === "u_3");

    const a2 = I.selectNextPick(Object.assign({}, base, { entries, shownEntryIds: new Set([3]) }));
    check("shown 3 → next newest unshown id 2", a2.entryId === 2 && a2.reason === "new" && a2.body.includes("제욱 추천"), JSON.stringify(a2));

    const a3 = I.selectNextPick(Object.assign({}, base, { entries, shownEntryIds: new Set([1, 2, 3]), lastEntryId: 3, random: () => 0 }));
    check("exhausted → random repeat excluding last (id 3)", a3.reason === "repeat" && a3.exhausted === true && a3.entryId === 2, JSON.stringify(a3));
    const a4 = I.selectNextPick(Object.assign({}, base, { entries, shownEntryIds: new Set([1, 2, 3]), lastEntryId: 3, random: () => 0.999 }));
    check("exhausted → never immediate repeat", a4.entryId !== 3 && a4.entryId === 1, JSON.stringify(a4));

    const single = [{ id: 5, authorId: "mj", titleKo: "혼자", subText: "", createdAt: "" }];
    const a5 = I.selectNextPick(Object.assign({}, base, { entries: single, shownEntryIds: new Set([5]), lastEntryId: 5 }));
    check("single entry exhausted still picks it", a5.entryId === 5 && a5.exhausted === true && a5.reason === "repeat");

    const a6 = I.selectNextPick(Object.assign({}, base, { entries: [], shownEntryIds: new Set(), shownQuoteKeys: new Set() }));
    check("no entries → builtin fallback", a6.kind === "builtin" && a6.reason === "builtin" && a6.exhausted === true && a6.quoteKey === "t30-grand", JSON.stringify(a6));
    check("builtin body", a6.body.includes("타카하시 수첩대상"), a6.body);

    const shownMost = new Set(I.BUILTIN_QUOTES.slice(1).map((q) => q.id));
    const a7 = I.selectNextPick(Object.assign({}, base, { entries: [], shownEntryIds: new Set(), shownQuoteKeys: shownMost }));
    check("builtin unshown first", a7.quoteKey === "t30-grand", a7.quoteKey);

    const shownAllQuotes = new Set(I.BUILTIN_QUOTES.map((q) => q.id));
    const a8 = I.selectNextPick(
      Object.assign({}, base, { entries: [], shownEntryIds: new Set(), shownQuoteKeys: shownAllQuotes, lastQuoteKey: "t30-grand", random: () => 0 })
    );
    check("builtin all shown → exclude last", a8.quoteKey === "t28-escape", a8.quoteKey);

    const payloadNew = I.buildDailyPushPayload(a1, "2026-12-28");
    check("payload title = today date", payloadNew.title === "12월 28일 (월) · 오늘의 한 장", payloadNew.title);
    check("payload no footer when new", payloadNew.footer === "" && payloadNew.exhausted === false);
    const payloadRepeat = I.buildDailyPushPayload(a3, "2026-12-28");
    check("payload footer when exhausted", payloadRepeat.footer === I.EXHAUSTED_FOOTER && payloadRepeat.exhausted === true, payloadRepeat.footer);

    // ---------- 3. HTTP + DB 통합 ----------
    const env = {
      DB: makeDb({
        entries: [
          { id: 1, author_id: "mj", title_ko: "매일 행복할 순 없지만, 행복한 일은 매일 있다", sub_text: "곰돌이 푸" },
          { id: 2, author_id: "jewook", title_ko: "테스트 새 문장", sub_text: "원문" },
        ],
        subs: [
          { endpoint: "https://push.test/a", p256dh: UA_PUB, auth: UA_AUTH, notify_time: "06:00" },
          { endpoint: "https://push.test/b", p256dh: UA_PUB, auth: UA_AUTH, notify_time: "07:30" },
        ],
      }),
    };
    I.resetSchemaCache();

    const h0 = await jsonOf(await I.handleRequest(req("/api/health"), env));
    check("health pushCronUtc/pushMode", h0.pushCronUtc === "*/15 * * * *" && h0.pushMode === "per-user-time", JSON.stringify(h0));
    check("health counts", h0.totalEntriesCount === 2 && h0.unshownEntriesCount === 2 && h0.exhausted === false, JSON.stringify(h0));

    const pv0 = await jsonOf(await I.handleRequest(req("/api/push/preview"), env));
    check("preview newest entry + author", pv0.body === "“테스트 새 문장” — 제욱 추천" && pv0.reason === "new" && pv0.exhausted === false, JSON.stringify(pv0));
    check("preview title has today KST date", /^\d{1,2}월 \d{1,2}일 \([일월화수목금토]\) · 오늘의 한 장$/.test(pv0.title), pv0.title);
    check("preview doesn't persist pick", Object.keys(env.DB.state.picks).length === 0, JSON.stringify(Object.keys(env.DB.state.picks)));

    const pvB = await jsonOf(await I.handleRequest(req("/api/push/preview?endpoint=" + encodeURIComponent("https://push.test/b")), env));
    check("preview endpoint → subscribed + notifyTime", pvB.subscribed === true && pvB.notifyTime === "07:30", JSON.stringify({ s: pvB.subscribed, t: pvB.notifyTime }));

    // subscribe with notifyTime (21:05 → 21:00)
    const subRes = await I.handleRequest(
      req("/api/push/subscribe", {
        method: "POST",
        body: { subscription: { endpoint: "https://push.test/c", keys: { p256dh: UA_PUB, auth: UA_AUTH } }, userKey: "u1", notifyTime: "21:05" },
      }),
      env
    );
    const subJson = await jsonOf(subRes);
    check("subscribe saves rounded notifyTime", subRes.status === 200 && subJson.notifyTime === "21:00" && subJson.count === 3, JSON.stringify(subJson));
    check("subscriber row notify_time", env.DB.state.subs.find((x) => x.endpoint === "https://push.test/c").notify_time === "21:00");

    const badSub = await I.handleRequest(
      req("/api/push/subscribe", {
        method: "POST",
        body: { subscription: { endpoint: "https://push.test/d", keys: { p256dh: UA_PUB, auth: UA_AUTH } }, notifyTime: "99:99" },
      }),
      env
    );
    check("subscribe invalid notifyTime → 400", badSub.status === 400);

    // subscribe without notifyTime keeps existing (legacy client)
    const keepRes = await I.handleRequest(
      req("/api/push/subscribe", {
        method: "POST",
        body: { subscription: { endpoint: "https://push.test/b", keys: { p256dh: UA_PUB, auth: UA_AUTH } }, userKey: "u-b" },
      }),
      env
    );
    const keepJson = await jsonOf(keepRes);
    check("resubscribe without time keeps saved time", keepJson.notifyTime === "07:30", JSON.stringify(keepJson));

    // settings
    const setRes = await I.handleRequest(
      req("/api/push/settings", { method: "POST", body: { endpoint: "https://push.test/c", notifyTime: "7:45" } }),
      env
    );
    const setJson = await jsonOf(setRes);
    check("settings updates notify_time", setRes.status === 200 && setJson.notifyTime === "07:45" && env.DB.state.subs.find((x) => x.endpoint === "https://push.test/c").notify_time === "07:45", JSON.stringify(setJson));
    const set404 = await I.handleRequest(
      req("/api/push/settings", { method: "POST", body: { endpoint: "https://push.test/nope", notifyTime: "07:00" } }),
      env
    );
    check("settings unknown endpoint → 404", set404.status === 404);
    const set400 = await I.handleRequest(
      req("/api/push/settings", { method: "POST", body: { endpoint: "https://push.test/c", notifyTime: "nope" } }),
      env
    );
    check("settings invalid time → 400", set400.status === 400);

    // cron: 2026-12-28 06:00 KST
    const calls1 = stubPushFetch();
    const r1 = await I.runDailyPush(env, Date.parse("2026-12-27T21:00:00Z"));
    restoreFetch();
    check("06:00 KST → only 06:00 sub sent", r1.sent === 1 && r1.due === 1 && r1.failed === 0, JSON.stringify(r1));
    check("push called once to sub a", calls1.length === 1 && calls1[0].url === "https://push.test/a" && calls1[0].method === "POST", JSON.stringify(calls1.map((c) => c.url)));
    check("pick = newest entry 2 (new)", r1.quoteKey === "u_2" && r1.reason === "new", JSON.stringify(r1));
    const subA = env.DB.state.subs.find((x) => x.endpoint === "https://push.test/a");
    check("last_sent_date set for a", subA.last_sent_date === "2026-12-28", String(subA.last_sent_date));
    check("push_log records shown entry", env.DB.state.pushLog.length === 1 && env.DB.state.pushLog[0].entry_id === 2 && env.DB.state.pushLog[0].is_test === 0);
    check("daily_picks saved for date", env.DB.state.picks["2026-12-28"] && env.DB.state.picks["2026-12-28"].entry_id === 2);

    const h1 = await jsonOf(await I.handleRequest(req("/api/health"), env));
    check("health after first send: 1 unshown, not exhausted", h1.unshownEntriesCount === 1 && h1.exhausted === false, JSON.stringify(h1));

    // same bucket again → no duplicate
    const calls2 = stubPushFetch();
    const r2 = await I.runDailyPush(env, Date.parse("2026-12-27T21:00:00Z"));
    restoreFetch();
    check("same day same bucket → no duplicate", r2.sent === 0 && r2.due === 0 && calls2.length === 0, JSON.stringify(r2));

    // 06:15 → nobody
    const r3 = await I.runDailyPush(env, Date.parse("2026-12-27T21:15:00Z"));
    check("unmatched bucket → nobody", r3.due === 0 && r3.sent === 0, JSON.stringify(r3));

    // 07:30 → sub b gets the same day's pick (entry 2)
    const calls3 = stubPushFetch();
    const r4 = await I.runDailyPush(env, Date.parse("2026-12-27T22:30:00Z"));
    restoreFetch();
    check("07:30 KST → sub b sent same pick", r4.sent === 1 && calls3.length === 1 && calls3[0].url === "https://push.test/b" && r4.quoteKey === "u_2", JSON.stringify(r4));
    check("push_log 2 rows for entry 2", env.DB.state.pushLog.filter((l) => l.entry_id === 2).length === 2);

    // next day 06:00 → unshown entry 1 first
    const calls4 = stubPushFetch();
    const r5 = await I.runDailyPush(env, Date.parse("2026-12-28T21:00:00Z"));
    restoreFetch();
    check("next day → next unshown (entry 1)", r5.sent === 1 && r5.date === "2026-12-29" && r5.quoteKey === "u_1" && r5.reason === "new", JSON.stringify(r5));
    const h2 = await jsonOf(await I.handleRequest(req("/api/health"), env));
    check("health exhausted after all shown", h2.unshownEntriesCount === 0 && h2.exhausted === true, JSON.stringify(h2));

    // day 3 → exhausted repeat, excludes last (1) → 2
    const calls5 = stubPushFetch();
    const r6 = await I.runDailyPush(env, Date.parse("2026-12-29T21:00:00Z"));
    restoreFetch();
    check("exhausted day → random repeat excluding last", r6.sent === 1 && r6.reason === "repeat" && r6.quoteKey === "u_2", JSON.stringify(r6));
    const pick3 = env.DB.state.picks["2026-12-30"];
    check("daily pick marks exhausted", pick3 && pick3.exhausted === 1 && pick3.reason === "repeat", JSON.stringify(pick3));

    // preview for a future date does not persist
    const pvF = await jsonOf(await I.handleRequest(req("/api/push/preview?date=2027-01-01"), env));
    check("preview date=2027-01-01 doesn't persist", pvF.ok === true && !env.DB.state.picks["2027-01-01"], JSON.stringify(pvF).slice(0, 120));
    check("preview exhausted flag", pvF.exhausted === true && pvF.unshownEntriesCount === 0, JSON.stringify({ e: pvF.exhausted, u: pvF.unshownEntriesCount }));

    // test push: no rotation change, is_test=1
    const logCountBefore = env.DB.state.pushLog.length;
    const sentBefore = env.DB.state.subs.find((x) => x.endpoint === "https://push.test/b").last_sent_date;
    const calls6 = stubPushFetch();
    const tRes = await I.handleRequest(req("/api/push/test", { method: "POST", body: { endpoint: "https://push.test/b" } }), env);
    restoreFetch();
    const tJson = await jsonOf(tRes);
    check("test push ok + preview payload", tRes.status === 200 && tJson.ok === true && tJson.preview.title.includes("· 오늘의 한 장"), JSON.stringify(tJson).slice(0, 200));
    check("test push sent via fetch", calls6.length === 1 && calls6[0].url === "https://push.test/b");
    const lastLog = env.DB.state.pushLog[env.DB.state.pushLog.length - 1];
    check("test logged as is_test=1, no last_sent_date change", env.DB.state.pushLog.length === logCountBefore + 1 && lastLog.is_test === 1 && env.DB.state.subs.find((x) => x.endpoint === "https://push.test/b").last_sent_date === sentBefore);
    const t404 = await I.handleRequest(req("/api/push/test", { method: "POST", body: { endpoint: "https://push.test/nope" } }), env);
    check("test push unknown endpoint → 404", t404.status === 404);

    // legacy endpoint /api/load still works
    const loadJson = await jsonOf(await I.handleRequest(req("/api/load"), env));
    check("/api/load unchanged", loadJson.ok === true && loadJson.members.length === 3 && loadJson.entries.length === 2, JSON.stringify({ m: loadJson.members.length, e: loadJson.entries.length }));

    // 410 gone → subscription removed
    const envGone = {
      DB: makeDb({
        entries: [{ id: 1, author_id: "mj", title_ko: "하나" }],
        subs: [{ endpoint: "https://push.test/gone", p256dh: UA_PUB, auth: UA_AUTH, notify_time: "06:00" }],
      }),
    };
    I.resetSchemaCache();
    stubPushFetch({ "https://push.test/gone": 410 });
    const rGone = await I.runDailyPush(envGone, Date.parse("2026-12-27T21:00:00Z"));
    restoreFetch();
    check("410 → removed", rGone.removed === 1 && rGone.sent === 0 && envGone.DB.state.subs.length === 0, JSON.stringify(rGone));

    // no entries → builtin fallback on cron
    const envEmpty = {
      DB: makeDb({ entries: [], subs: [{ endpoint: "https://push.test/e", p256dh: UA_PUB, auth: UA_AUTH, notify_time: "06:00" }] }),
    };
    I.resetSchemaCache();
    stubPushFetch();
    const rEmpty = await I.runDailyPush(envEmpty, Date.parse("2026-12-27T21:00:00Z"));
    restoreFetch();
    check("cron with no entries → builtin quote", rEmpty.sent === 1 && rEmpty.reason === "builtin" && I.BUILTIN_QUOTES.some((q) => q.id === rEmpty.quoteKey), JSON.stringify(rEmpty));
    check("builtin pick exhausted=1", envEmpty.DB.state.picks["2026-12-28"].exhausted === 1 && envEmpty.DB.state.picks["2026-12-28"].kind === "builtin");

    // unsubscribe still works
    const unsub = await jsonOf(await I.handleRequest(req("/api/push/unsubscribe", { method: "POST", body: { endpoint: "https://push.test/a" } }), env));
    check("unsubscribe works", unsub.ok === true && unsub.count === 2, JSON.stringify(unsub));

    // ensure schema missing columns path: PRAGMA without notify_time triggers ALTER (mock tolerates)
    const legacyDb = makeDb({ subs: [{ endpoint: "https://push.test/old", p256dh: UA_PUB, auth: UA_AUTH, notify_time: "09:00" }] });
    const origPrepare = legacyDb.prepare.bind(legacyDb);
    legacyDb.prepare = (sql) => {
      if (sql.replace(/\s+/g, " ").trim() === "PRAGMA table_info(push_subscriptions)") {
        return {
          async all() {
            return { results: ["endpoint", "p256dh", "auth", "user_key", "created_at"].map((name) => ({ name })) };
          },
        };
      }
      return origPrepare(sql);
    };
    I.resetSchemaCache();
    const envLegacy = { DB: legacyDb };
    const legacySub = await jsonOf(
      await I.handleRequest(
        req("/api/push/subscribe", {
          method: "POST",
          body: { subscription: { endpoint: "https://push.test/old", keys: { p256dh: UA_PUB, auth: UA_AUTH } }, notifyTime: "08:00" },
        }),
        envLegacy
      )
    );
    check("ensurePushSchema ALTER path works", legacySub.ok === true && legacySub.notifyTime === "08:00", JSON.stringify(legacySub));

    window.__dbState = env.DB.state; // debugging aid
  } catch (err) {
    results.push({ name: "UNCAUGHT: " + (err && err.message ? err.message : String(err)), pass: false, extra: err && err.stack ? String(err.stack).split("\n").slice(0, 3).join(" | ") : "" });
  } finally {
    restoreFetch();
  }
  return results;
}
