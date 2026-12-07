"""TradingView 경제 일정 → cal/tv.json (GitHub Actions tvcal.yml 이 2시간마다)
브라우저에서 바로 못 읽어서(출처 제한) 여기서 받아 저장소에 둠. 바뀐 게 있을 때만 커밋."""
import datetime as dt
import json
import os
import time
import urllib.error
import urllib.request

URL = "https://economic-calendar.tradingview.com/events?from={a}&to={b}&countries={c}&minImportance=0"
COUNTRIES = "US,KR,CN,JP,EU,DE,GB"
now = dt.datetime.now(dt.timezone.utc)
a = (now - dt.timedelta(days=21)).strftime("%Y-%m-%dT00:00:00.000Z")
b = (now + dt.timedelta(days=60)).strftime("%Y-%m-%dT00:00:00.000Z")
req = urllib.request.Request(URL.format(a=a, b=b, c=COUNTRIES), headers={
    "Origin": "https://www.tradingview.com", "Referer": "https://www.tradingview.com/", "User-Agent": "Mozilla/5.0"})


def get(r, timeout=30):
    """요청 + 429(요청이 너무 많음)·일시 오류면 기다렸다가 다시 (최대 4번)"""
    for i, wait in enumerate((0, 10, 30, 60)):
        time.sleep(wait)
        try:
            return json.load(urllib.request.urlopen(r, timeout=timeout))
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or i == 3:
                raise
            print("  잠깐 막힘", e.code, "→", (10, 30, 60)[i], "초 뒤 다시")
        except urllib.error.URLError:
            if i == 3:
                raise


js = get(req)
rows = js.get("result", js) if isinstance(js, dict) else js
info, ev = {}, []
for r in rows:
    key = r.get("ticker") or (r.get("country", "") + ":" + (r.get("indicator") or r.get("title", "")))
    if r.get("comment") and key not in info:
        info[key] = r["comment"][:600]
    ev.append({k: r.get(k) for k in ("date", "title", "country", "period", "actual", "forecast", "previous", "unit", "scale", "importance")} | {"k": key})
ev.sort(key=lambda x: x["date"] or "")
CAL = os.path.join(os.path.dirname(__file__), "..", "..", "cal")


def save(name, data, same):
    path = os.path.join(CAL, name)
    try:
        if same(json.load(open(path, encoding="utf-8"))):
            return print(name, "바뀐 것 없음")
    except Exception:
        pass
    json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(name, "저장")


# 설명(info)은 거의 안 바뀌니 따로 (저장소가 덜 커지게). 기존 설명에 새 것만 더함
try:
    allinfo = json.load(open(os.path.join(CAL, "tvinfo.json"), encoding="utf-8"))
except Exception:
    allinfo = {}
merged = {**allinfo, **info}
save("tvinfo.json", merged, lambda o: o == merged)
save("tv.json", {"updated": now.strftime("%Y-%m-%d %H:%M UTC"), "events": ev}, lambda o: o.get("events") == ev)


# ---------------- 지표별 과거 발표치 (차트·발표일 시장 반응용): 중요 지표만 5년 ----------------
# 평소(하루 한 번)는 최근 70일만 받아 기존 기록에 합치고, 5년 전체는 30일에 한 번 (한꺼번에 62번 요청하면 429 로 막혀서, 2026-12-08)
# 실패해도 다른 것(tv.json·mkt.json)은 저장되게 이 부분만 건너뜀
HIST = os.path.join(CAL, "tvhist.json")
try:
    hist = json.load(open(HIST, encoding="utf-8"))
except Exception:
    hist = {}
today = now.strftime("%Y-%m-%d")
if hist.get("_day") != today or hist.get("_v") != 3:
    try:
        last_full = hist.get("_full") or hist.get("_day")   # _full 이 없던 옛 파일은 _day 날 5년 전체를 받은 것
        full = hist.get("_v") != 3 or not last_full or (now - dt.datetime.fromisoformat(last_full + "T00:00:00+00:00")).days >= 30
        keys = {e["k"] for e in ev if (e.get("importance") or 0) >= 1}
        series = {} if full else {k: {r[0]: r[1:] for r in v} for k, v in hist.items() if not k.startswith("_")}
        names = {} if full else dict(hist.get("_names") or {})
        start = now - (dt.timedelta(days=365 * 5 + 30) if full else dt.timedelta(days=70))
        n = 0
        while start < now:   # 한 달씩 나눠 받기 (한 번에 받는 개수에 제한이 있음)
            end = min(now + dt.timedelta(days=1), start + dt.timedelta(days=31))
            r2 = urllib.request.Request(URL.format(a=start.strftime("%Y-%m-%dT00:00:00.000Z"), b=end.strftime("%Y-%m-%dT00:00:00.000Z"), c=COUNTRIES), headers=req.headers)
            if n:
                time.sleep(2)   # 요청 사이 쉬기
            rows2 = get(r2, timeout=60)
            n += 1
            rows2 = rows2.get("result", rows2) if isinstance(rows2, dict) else rows2
            for r in rows2:
                k = r.get("ticker") or (r.get("country", "") + ":" + (r.get("indicator") or r.get("title", "")))
                if k in keys:
                    names[k] = [r.get("country"), r.get("title")]
                if k in keys and r.get("actual") is not None:
                    series.setdefault(k, {})[r["date"][:16]] = [r.get("actual"), r.get("forecast")]
            start = end
        out = {"_day": today, "_v": 3, "_full": today if full else last_full, "_names": names}
        for k, m in series.items():
            out[k] = [[d] + list(v) for d, v in sorted(m.items())]
        drop = ("_day",)   # _full 이 바뀌면 저장 (평소엔 최근 70일만 3번 요청이라 2시간마다 돌아도 괜찮음)
        save("tvhist.json", out, lambda o: {k: v for k, v in o.items() if k not in drop} == {k: v for k, v in out.items() if k not in drop})
        print("과거 발표치:", "5년 전체" if full else "최근 70일 합침", f"(요청 {n}번)", len(series), "지표,", sum(len(v) for v in series.values()), "개")
    except Exception as e:
        print("과거 발표치 받기 실패 (이번엔 건너뜀, 기존 것 유지):", repr(e)[:200])


# ---------------- 미국 주가지수 (Yahoo): 지표 비교 차트용 ----------------
def yahoo(sym):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=5y&interval=1d"
    js = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))["chart"]["result"][0]
    d, v = [], []
    for t, c in zip(js["timestamp"], js["indicators"]["quote"][0]["close"]):
        if c is not None:
            d.append(dt.datetime.fromtimestamp(t, dt.timezone(dt.timedelta(hours=-5))).strftime("%Y-%m-%d")); v.append(round(c, 2))
    return {"d": d, "v": v}


mk = {}
for key, sym in (("SP500", "%5EGSPC"), ("NASDAQ", "%5EIXIC"), ("US10Y", "%5ETNX")):
    try:
        mk[key] = yahoo(sym)
    except Exception as e:
        print("Yahoo", key, "실패:", e)
if mk:
    save("mkt.json", mk, lambda o: o == mk)
