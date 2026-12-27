import functools
import http.server
import json
import os
import threading
from datetime import datetime, timedelta, timezone

os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/workspace/.pw-browsers")
os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/.pwlibs/usr/lib/x86_64-linux-gnu:/workspace/.pwlibs/lib/x86_64-linux-gnu")

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
WEB_ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
MINI_ROOT = "/workspace/mini-apps/takahashi-daily-quote"
WEB_PORT = 8765
MINI_PORT = 8766


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server(root, port):
    handler = functools.partial(QuietHandler, directory=root)
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


def kst_now():
    return datetime.now(timezone(timedelta(hours=9)))


def kst_labels():
    d = kst_now()
    wd = "일월화수목금토"[d.weekday() if d.weekday() < 7 else 0]
    wd = "월화수목금토일"[d.weekday()]
    label = f"{d.month}월 {d.day}일 ({wd})"
    full = f"{d.year}년 {d.month}월 {d.day}일 ({wd}요일)"
    return label, full


def main():
    test_html = os.path.join(WEB_ROOT, "__test_worker.html")
    with open(test_html, "w", encoding="utf-8") as f:
        f.write(
            "<!doctype html><meta charset='utf-8'><title>worker test</title>"
            "<script type='module'>"
            "import * as ns from './worker/src/index.js';"
            "window.__mod = ns.default; window.__internal = ns.__internal; window.__ready = true;"
            "</script>"
        )

    web_srv = start_server(WEB_ROOT, WEB_PORT)
    mini_srv = start_server(MINI_ROOT, MINI_PORT)
    failures = 0
    today_label, today_full = kst_labels()

    def report(title, checks):
        nonlocal failures
        print(f"\n=== {title} ===")
        for item in checks:
            name, ok = item[0], item[1]
            extra = item[2] if len(item) > 2 else ""
            if not ok:
                failures += 1
            print(f"[{'PASS' if ok else 'FAIL'}] {name}" + ("" if ok else f" -> {extra}"))

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # ---------- A. Worker tests ----------
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"http://127.0.0.1:{WEB_PORT}/__test_worker.html")
            page.wait_for_function("window.__ready === true", timeout=10000)
            with open(os.path.join(HERE, "worker_test.js"), encoding="utf-8") as f:
                worker_test_js = f.read()
            results = page.evaluate(worker_test_js)
            checks = [(r["name"], r["pass"], r.get("extra", "")) for r in results]
            checks.append(("no worker page errors", len(errors) == 0, str(errors)))
            report("Worker unit + integration tests", checks)
            page.close()

            # ---------- B. Web index.html (mock API) ----------
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page = ctx.new_page()
            page_errors = []
            dialogs = []
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))

            state = {
                "members": [
                    {"id": "mj", "name": "차명진", "tag": "MJ"},
                    {"id": "jewook", "name": "백제욱", "tag": "제욱"},
                    {"id": "soyeon", "name": "이소연", "tag": "소연"},
                    {"id": "hyunwoo", "name": "송현우", "tag": "현우"},
                    {"id": "boyoung", "name": "유보영", "tag": "보영"},
                ],
                "entries": [
                    {
                        "id": 7,
                        "kind": "quote",
                        "authorId": "jewook",
                        "titleKo": "테스트 문장입니다",
                        "subText": "원문",
                        "lines": [],
                        "story": "메모",
                        "sourceUrl": "",
                        "art": "art-garden.jpg",
                        "createdAt": "2026-12-27",
                    }
                ],
                "likeCounts": {"u_7": 2},
            }
            mock = {"exhausted": False, "calls": []}

            def mock_api(route):
                req = route.request
                path = req.url.split("workers.dev", 1)[1]
                mock["calls"].append((req.method, path, req.post_data))
                cors = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8"}
                if path.startswith("/api/state") or path.startswith("/api/load"):
                    route.fulfill(status=200, headers=cors, body=json.dumps(dict(state, ok=True), ensure_ascii=False))
                elif path.startswith("/api/push/preview"):
                    exhausted = mock["exhausted"]
                    body = {
                        "ok": True,
                        "dateLabel": today_label,
                        "dateFull": today_full,
                        "title": f"{today_label} · 오늘의 한 장",
                        "body": "“테스트 문장입니다” — 제욱 추천",
                        "footer": "보여줄 새 카드가 다 돌았어요 · 새 문장을 올려 주세요" if exhausted else "",
                        "exhausted": exhausted,
                        "reason": "new",
                        "totalEntriesCount": 1,
                        "unshownEntriesCount": 0 if exhausted else 1,
                        "subscribed": False,
                    }
                    route.fulfill(status=200, headers=cors, body=json.dumps(body, ensure_ascii=False))
                elif path.startswith("/api/push/settings"):
                    b = json.loads(req.post_data or "{}")
                    route.fulfill(status=200, headers=cors, body=json.dumps({"ok": True, "notifyTime": b.get("notifyTime")}))
                elif path.startswith("/api/push/public-key"):
                    route.fulfill(status=200, headers=cors, body=json.dumps({"ok": True, "publicKey": "x"}))
                else:
                    route.fulfill(status=200, headers=cors, body=json.dumps(dict(state, ok=True), ensure_ascii=False))

            page.route("https://daily-quote-api.mj-awethings.workers.dev/**", mock_api)
            page.goto(f"http://127.0.0.1:{WEB_PORT}/index.html", wait_until="load")
            page.wait_for_timeout(1200)

            checks = []
            boxes = page.eval_on_selector_all(
                ".top-actions .pill-btn",
                "els => els.map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim(), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })",
            )
            checks.append(
                (
                    "4 top buttons visible @390",
                    len(boxes) == 4 and all(b[3] > 40 and b[4] >= 40 and b[1] >= 0 and b[1] + b[3] <= 390 for b in boxes),
                    json.dumps(boxes, ensure_ascii=False),
                )
            )
            overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            checks.append(("no horizontal overflow @390", overflow <= 0, str(overflow)))

            page.click("#pushBtn")
            page.wait_for_timeout(900)
            drawer_open = page.eval_on_selector("#notifyDrawer", "el => el.classList.contains('open')")
            checks.append(("notify drawer opens on 🔔 알림", drawer_open, str(drawer_open)))
            checks.append(("no native dialog", len(dialogs) == 0, str(dialogs)))
            checks.append(
                (
                    "preview title = today KST + 오늘의 한 장",
                    page.inner_text("#notifyBannerTitle").strip() == f"{today_label} · 오늘의 한 장",
                    page.inner_text("#notifyBannerTitle"),
                )
            )
            checks.append(
                (
                    "preview body = newest entry + author tag",
                    page.inner_text("#notifyBannerBody").strip() == "“테스트 문장입니다” — 제욱 추천",
                    page.inner_text("#notifyBannerBody"),
                )
            )
            checks.append(("preview clock default 06:00 → 오전 6:00", page.inner_text("#notifyPreviewClock") == "오전 6:00", page.inner_text("#notifyPreviewClock")))
            checks.append(("preview banner time", page.inner_text("#notifyBannerTime") == "오전 6:00", page.inner_text("#notifyBannerTime")))
            checks.append(("preview meta full date", page.inner_text("#notifyPreviewDate") == today_full, page.inner_text("#notifyPreviewDate")))
            checks.append(("app name shown", "우리들의 다정한 명언일력" in page.inner_text(".push-banner-app")))
            rule_note = page.evaluate("() => [...document.querySelectorAll('#notifyDrawer .share-note')].map(e => e.textContent.trim())[0]")
            checks.append(("rule note line", rule_note == "새 글 우선 → 랜덤 순환 · 당일 날짜 자동 표시", rule_note))
            chips = page.eval_on_selector_all("#notifyChips .chip", "els => els.map(e => e.textContent)")
            checks.append(("quick chips", chips == ["06:00", "07:00", "08:00", "09:00", "21:00"], str(chips)))
            checks.append(("chip active 06:00", page.eval_on_selector_all("#notifyChips .chip.active", "els => els.map(e => e.textContent)") == ["06:00"]))
            checks.append(("exhausted note hidden", page.eval_on_selector("#notifyExhaustedNote", "el => el.hidden") is True))
            checks.append(("banner footer hidden", page.eval_on_selector("#notifyBannerFoot", "el => el.hidden") is True))
            checks.append(("main btn = 알림 켜기", page.inner_text("#notifyMainBtn").strip() == "알림 켜기", page.inner_text("#notifyMainBtn")))
            checks.append(("test/off disabled when off", page.eval_on_selector("#notifyTestBtn", "el => el.disabled") and page.eval_on_selector("#notifyOffBtn", "el => el.disabled")))

            # quick chip → time change + localStorage
            page.click("#notifyChips .chip:has-text('07:00')")
            page.wait_for_timeout(400)
            checks.append(("chip 07:00 → clock 오전 7:00", page.inner_text("#notifyPreviewClock") == "오전 7:00", page.inner_text("#notifyPreviewClock")))
            checks.append(("chip 07:00 → input value 07:00", page.eval_on_selector("#notifyTimeInput", "el => el.value") == "07:00"))
            checks.append(("chip 07:00 saved localStorage", page.evaluate("localStorage.getItem('dq_notify_time')") == "07:00"))
            settings_calls = [c for c in mock["calls"] if c[1].startswith("/api/push/settings")]
            checks.append(("no settings POST when not subscribed", len(settings_calls) == 0, str(settings_calls)))

            # time input change floors to 15 min
            page.eval_on_selector("#notifyTimeInput", "el => { el.value = '21:50'; el.dispatchEvent(new Event('change', {bubbles:true})); }")
            page.wait_for_timeout(400)
            checks.append(("21:50 floors to 21:45 in localStorage", page.evaluate("localStorage.getItem('dq_notify_time')") == "21:45", str(page.evaluate("localStorage.getItem('dq_notify_time')"))))
            checks.append(("clock 오후 9:45", page.inner_text("#notifyPreviewClock") == "오후 9:45", page.inner_text("#notifyPreviewClock")))

            # exhausted state on next open
            mock["exhausted"] = True
            page.click("#notifyDrawer [data-close]")
            page.wait_for_timeout(300)
            checks.append(("drawer closes", page.eval_on_selector("#notifyDrawer", "el => el.classList.contains('open')") is False))
            page.click("#pushBtn")
            page.wait_for_timeout(900)
            ex_text = page.inner_text("#notifyExhaustedNote")
            ex_hidden = page.eval_on_selector("#notifyExhaustedNote", "el => el.hidden")
            checks.append(("exhausted notice shown", ex_hidden is False and "한 장 올려 주시면 다음 알림에 먼저 떠요" in ex_text, ex_text))
            checks.append(("banner footer shown", page.eval_on_selector("#notifyBannerFoot", "el => el.hidden") is False and "새 카드가 다 돌았어요" in page.inner_text("#notifyBannerFoot"), page.inner_text("#notifyBannerFoot")))

            # existing features preserved
            checks.append(("BGM button exists", page.query_selector("#bgmBtn") is not None))
            checks.append(("crop overlay exists", page.query_selector("#cropOverlay") is not None))
            checks.append(("filter chips 8", len(page.eval_on_selector_all("#filterStrip .chip", "els => els.map(e => e.textContent)")) == 8))
            page.click("#notifyDrawer [data-close]")
            page.wait_for_timeout(300)
            counter0 = page.inner_text("#counterText")
            page.click("#nextBtn")
            page.wait_for_timeout(350)
            checks.append(("next card flips", page.inner_text("#counterText") != counter0, page.inner_text("#counterText")))
            sw_text = page.request.get(f"http://127.0.0.1:{WEB_PORT}/sw.js").text()
            checks.append(("sw.js cache daily-quote-v4", 'daily-quote-v4' in sw_text))
            checks.append(("no page errors (web)", len(page_errors) == 0, str(page_errors)))
            report("Web PWA index.html (mock API)", checks)
            page.close()
            ctx.close()

            # ---------- C. Pickle mini-app index.html ----------
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page = ctx.new_page()
            page_errors = []
            dialogs = []
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            page.add_init_script("window.initialData = " + json.dumps(state, ensure_ascii=False) + ";")

            def mini_api(route):
                cors = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8"}
                route.fulfill(status=200, headers=cors, body=json.dumps(dict(state, ok=True), ensure_ascii=False))

            page.route("**/api/**", mini_api)
            page.goto(f"http://127.0.0.1:{MINI_PORT}/index.html", wait_until="load")
            page.wait_for_timeout(900)

            checks = []
            boxes = page.eval_on_selector_all(
                ".top-actions .pill-btn",
                "els => els.map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim(), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })",
            )
            checks.append(
                (
                    "mini: 4 top buttons visible @390",
                    len(boxes) == 4 and all(b[3] > 40 and b[4] >= 40 and b[1] >= 0 and b[1] + b[3] <= 390 for b in boxes),
                    json.dumps(boxes, ensure_ascii=False),
                )
            )
            overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            checks.append(("mini: no horizontal overflow @390", overflow <= 0, str(overflow)))

            page.click("#pushBtn")
            page.wait_for_timeout(600)
            checks.append(("mini: drawer opens", page.eval_on_selector("#notifyDrawer", "el => el.classList.contains('open')") is True))
            checks.append(("mini: no native dialog", len(dialogs) == 0, str(dialogs)))
            checks.append(("mini: preview title today date", page.inner_text("#notifyBannerTitle").strip() == f"{today_label} · 오늘의 한 장", page.inner_text("#notifyBannerTitle")))
            checks.append(("mini: preview body newest entry", page.inner_text("#notifyBannerBody").strip() == "“테스트 문장입니다” — 제욱 추천", page.inner_text("#notifyBannerBody")))
            checks.append(("mini: clock 오전 6:00", page.inner_text("#notifyPreviewClock") == "오전 6:00", page.inner_text("#notifyPreviewClock")))
            checks.append(("mini: preview date full", page.inner_text("#notifyPreviewDate") == today_full, page.inner_text("#notifyPreviewDate")))
            chips = page.eval_on_selector_all("#notifyChips .chip", "els => els.map(e => e.textContent)")
            checks.append(("mini: quick chips", chips == ["06:00", "07:00", "08:00", "09:00", "21:00"], str(chips)))
            page.click("#notifyChips .chip:has-text('21:00')")
            page.wait_for_timeout(400)
            checks.append(("mini: 21:00 → 오후 9:00", page.inner_text("#notifyPreviewClock") == "오후 9:00", page.inner_text("#notifyPreviewClock")))
            checks.append(("mini: localStorage dq_notify_time 21:00", page.evaluate("localStorage.getItem('dq_notify_time')") == "21:00"))
            note_text = page.inner_text("#notifyDrawer .drawer-body")
            checks.append(("mini: note mentions web app link", "daily-quote-calendar" in note_text and page.query_selector("#notifyDrawer a[href='https://mj-cha.github.io/daily-quote-calendar/']") is not None))
            checks.append(("mini: no web-push buttons", page.query_selector("#notifyMainBtn") is None and page.query_selector("#notifyTestBtn") is None))
            checks.append(("mini: fab-mic preserved", page.query_selector(".fab-mic") is not None))
            checks.append(("mini: bgm button preserved", page.query_selector("#bgmBtn") is not None))
            checks.append(("mini: crop overlay preserved", page.query_selector("#cropOverlay") is not None))
            page.reload(wait_until="load")
            page.wait_for_timeout(700)
            page.click("#pushBtn")
            page.wait_for_timeout(500)
            checks.append(("mini: time persists after reload", page.inner_text("#notifyPreviewClock") == "오후 9:00", page.inner_text("#notifyPreviewClock")))
            checks.append(("mini: no page errors", len(page_errors) == 0, str(page_errors)))
            report("Pickle mini-app index.html", checks)
            page.close()
            ctx.close()

            browser.close()
    finally:
        web_srv.shutdown()
        mini_srv.shutdown()
        try:
            os.remove(test_html)
        except OSError:
            pass

    print("\nTOTAL FAILURES:", failures)
    raise SystemExit(1 if failures else 0)


if __name__ == "__main__":
    main()
