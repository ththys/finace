"""집 PC 매일 실행의 본체: KRX 가격 수집(pykrx → kospi.db) → 리포트 → 수급·매크로 → DB 백업 → 사이트 데이터 올리기

  python collect.py          처음이면 20년치 전체, 이후엔 새 날짜만 (kospi.bat · kospi_update.bat 이 updater.py 다음에 실행)
  python collect.py --full   전 종목 과거 가격을 처음부터 다시 받기 (몇 시간 걸림, 보통 필요 없음)

받는 종목: 코스피·코스닥 전 종목(우선주·스팩 제외) + 사이트에서 ☆ 누른 관심종목
.env: KRX_ID, KRX_PW (pykrx 1.2+ 는 KRX 정보데이터시스템 로그인 필요) + cloud.py · publish_site.py 가 쓰는 값
"""
import argparse
import contextlib
import datetime as dt
import io
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)   # 어디서 실행하든 이 폴더 기준 (kospi.db, .env, site_data/)

import cloud  # noqa: E402

cloud.load_env()
if not (os.getenv("KRX_ID") and os.getenv("KRX_PW")):
    sys.exit("KRX_ID / KRX_PW 가 없습니다. 이 폴더의 .env 파일에 적어 주세요.")


class _Out:
    """화면에 나오는 내용을 last_run.log 에도 저장 (창이 닫혀도 확인 가능).
    pykrx 가 로그인하면서 찍는 KRX 아이디 줄은 화면에도 로그에도 남기지 않음"""

    def __init__(self, *streams):
        self.streams, self.skip_newline = streams, False

    def write(self, x):
        if "로그인 ID" in x:
            x = "".join(line for line in x.splitlines(True) if "로그인 ID" not in line)
            self.skip_newline = not x          # print 는 줄바꿈을 따로 한 번 더 쓰므로 그것도 뺌
            if not x:
                return
        elif self.skip_newline and x == "\n":
            self.skip_newline = False
            return
        else:
            self.skip_newline = False
        for s in self.streams:
            try:
                s.write(x)
                s.flush()
            except Exception:
                pass

    def flush(self):
        pass

    def __getattr__(self, name):      # encoding, isatty 등은 진짜 화면 것 그대로
        return getattr(self.streams[0], name)


try:
    _log = open(os.path.join(HERE, "last_run.log"), "w", encoding="utf-8")
    sys.stdout, sys.stderr = _Out(sys.__stdout__, _log), _Out(sys.__stderr__, _log)
except Exception:
    pass

KRX_FAIL = os.path.join(HERE, ".krx_fail")   # 로그인이 거절된 기록 {env: .env 고친 시각, at, why}
krx = {"ok": None, "why": ""}   # 이번 실행의 로그인 결과


def _krx_skip():
    """같은 비밀번호로 최근 20시간 안에 거절당했으면 그 이유 (다시 두드리면 계정이 잠길 수 있어 건너뜀). .env 를 고치면 바로 다시 해 봄"""
    try:
        x = json.load(open(KRX_FAIL, encoding="utf-8"))
        if x["env"] == os.path.getmtime(os.path.join(HERE, ".env")) and time.time() - x["at"] < 20 * 3600:
            return x["why"]
    except Exception:
        return None


def load_pykrx():
    """pykrx 를 불러오고 KRX 로그인은 실행마다 딱 한 번만 함.
    pykrx 1.2 는 로그인이 거절되면 요청할 때마다 또 로그인해서(하루 98번, 2026-12-28) 계정이 잠길 수 있고, 거절 이유도 안 보여 줌.
    로그인이 안 돼도 가격·수급·옵션은 받아짐 (공매도 잔고만 빠짐)"""
    if "pykrx" in sys.modules:
        return
    uid, pw = os.environ.pop("KRX_ID", None), os.environ.pop("KRX_PW", None)   # import 할 때 저절로 로그인하지 않게 잠깐 뺌
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            __import__("pykrx.stock")
    finally:
        os.environ.update({k: v for k, v in (("KRX_ID", uid), ("KRX_PW", pw)) if v})
    try:
        from pykrx.website.comm import auth
        real, url = auth.login_krx, auth.LOGIN_URL
    except (ImportError, AttributeError):   # 로그인이 없는 pykrx (옛 버전·시험용)
        return

    def login(i, w, session=None):
        if krx["ok"] is False:
            return False
        session, last = session or auth.requests.Session(), {}

        def peek(resp, *a, **k):   # 서버가 준 거절 이유를 적어 둠
            if resp.url.startswith(url):
                try:
                    j = resp.json()
                    last["why"] = f"{j.get('_error_message') or '이유 없음'} ({j.get('_error_code') or '코드 없음'})".replace(i, "아이디")
                except ValueError:
                    last["why"] = f"KRX 응답을 읽지 못함 (HTTP {resp.status_code})"
        session.hooks["response"].append(peek)
        krx["ok"] = bool(real(i, w, session))
        krx["why"] = "" if krx["ok"] else last.get("why", "이유 없음")
        if not krx["ok"]:
            auth.set_auth_session(None)   # 한 시간 뒤 다시 로그인하다 거절돼도 더는 안 두드림
        return krx["ok"]

    def build(i=None, w=None):
        if krx["ok"] is False or not (i and w):
            return None
        ses = auth.KRXSession()
        return ses if ses.refresh(i, w) else None

    auth.login_krx, auth.build_krx_session = login, build
    old = _krx_skip()
    if old:
        krx.update(ok=False, why=old)
        print(f"KRX 로그인: 건너뜀. 지난번에 거절됨 → {old}")
    else:
        try:
            auth.set_auth_session(build(uid, pw))
        except Exception as e:   # 인터넷·KRX 사이트 문제는 거절이 아니라서 다음 실행 때 다시 함
            krx.update(ok=False, why="")
            print(f"KRX 로그인: 사이트에 연결하지 못함 ({type(e).__name__})")
        if krx["ok"]:
            print("KRX 로그인 완료")
            if os.path.exists(KRX_FAIL):
                os.remove(KRX_FAIL)
        elif krx["why"]:
            print(f"KRX 로그인 거절됨 → {krx['why']}")
            json.dump({"env": os.path.getmtime(os.path.join(HERE, ".env")), "at": time.time(), "why": krx["why"]}, open(KRX_FAIL, "w", encoding="utf-8"), ensure_ascii=False)
    if krx["ok"] is False:
        print("  → 로그인 없이 계속 받아요. 가격·수급·옵션은 그대로 받고, 공매도 잔고만 빠져요.")
        if krx["why"]:
            print("  → 고치려면 data.krx.co.kr 에서 직접 로그인해 보고, 비밀번호를 바꿨으면 이 폴더 .env 의 KRX_PW 도 바꿔 주세요.")


class _LazyStock:
    """pykrx 는 처음 쓸 때 불러옴 (받을 게 없으면 KRX 로그인도 안 함)"""
    def __getattr__(self, name):
        load_pykrx()
        from pykrx import stock as real
        globals()["stock"] = real
        return getattr(real, name)


stock = _LazyStock()

import db  # noqa: E402

YEARS = 20                # 처음 받을 기간
SLEEP = 0.5               # 요청 사이 대기(초) - 너무 줄이면 차단될 수 있음
HL_MAX_REQ = 700          # 한 번 실행에 고가·저가를 채울 날짜 수 (날짜 1개 = 요청 1번)

# 업종지수 중 섹터로 쓰지 않을 것(시장 전체, 규모별, 대표지수 등)
SKIP_KEYWORDS = ["코스피", "대형", "중형", "소형", "제조업", "200", "100", "50", "배당", "우량"]
KOSDAQ_SKIP = ["150", "대형", "중형", "소형", "기업부", "벤처", "프리미어", "글로벌", "우량", "종합"]
INSERT_PRICE = "INSERT OR REPLACE INTO prices (ticker, date, open, high, low, close, volume, value) VALUES (?,?,?,?,?,?,?,?)"


def watchlist():
    """사이트의 관심종목 {종목: {...}}. 못 읽으면 빈 목록으로 계속 (가격 수집은 전 종목이라 영향 없음)"""
    if not cloud.configured():
        return {}
    try:
        return cloud.watchlist()
    except Exception as e:
        print(f"  ⚠ 관심종목(Firebase)을 못 읽었어요 → 이번엔 관심종목 전용 작업을 건너뜀: {e}")
        return {}


# ---------------- 종목 · 섹터 ----------------

def update_master(conn, kospi_cap, kosdaq_cap):
    """코스피/코스닥 전 종목 이름 (ticker_master)"""
    rows = None
    try:  # 한 번의 요청으로 전 종목 이름을 받는 방법 (pykrx 내부 클래스)
        from pykrx.website.krx.market.ticker import StockTicker
        listed = StockTicker().listed
        mk = {"STK": "KOSPI", "KSQ": "KOSDAQ"}
        listed = listed[listed["시장"].isin(mk)]
        rows = [(t, r["종목"], mk[r["시장"]]) for t, r in listed.iterrows()]
    except Exception as e:
        print(f"  전 종목 목록 일괄 조회 실패, 개별 조회로 대체: {e}")
    if not rows:
        rows = [(t, stock.get_market_ticker_name(t), "KOSPI") for t in kospi_cap.index]
        rows += [(t, stock.get_market_ticker_name(t), "KOSDAQ") for t in kosdaq_cap.index]
    conn.execute("DELETE FROM ticker_master")
    conn.executemany("INSERT OR REPLACE INTO ticker_master VALUES (?,?,?)", rows)
    conn.commit()
    print(f"  검색용 종목 목록 {len(rows)}개 저장")


def fetch_universe(conn, kospi_cap, kosdaq_cap, watch):
    """코스피·코스닥 전체(우선주·스팩 제외) + 관심종목. 반환: {종목: (시총, 시장)}"""
    names = dict(conn.execute("SELECT ticker, name FROM ticker_master").fetchall())

    def clean(cap):
        cap = cap[(cap["시가총액"] > 0) & cap.index.str.endswith("0")]            # 끝자리 0 이 아니면 우선주
        return cap[[("스팩" not in names.get(t, "")) for t in cap.index]].sort_values("시가총액", ascending=False)

    universe = {t: (float(c), "KOSPI") for t, c in clean(kospi_cap)["시가총액"].items()}
    universe.update({t: (float(c), "KOSDAQ") for t, c in clean(kosdaq_cap)["시가총액"].items()})
    added = 0
    for t, w in watch.items():          # 관심종목은 우선주·스팩이어도 받음
        if t in universe:
            continue
        if t in kospi_cap.index:
            universe[t] = (float(kospi_cap.loc[t, "시가총액"]), "KOSPI")
        elif t in kosdaq_cap.index:
            universe[t] = (float(kosdaq_cap.loc[t, "시가총액"]), "KOSDAQ")
        else:
            print(f"  ⚠ 관심 종목 {t} {w.get('name', '')}: 오늘 시세 없음 (상장폐지/거래정지?)")
            continue
        added += 1
    k = sum(1 for _, m in universe.values() if m == "KOSPI")
    print(f"  코스피 {k} + 코스닥 {len(universe) - k}종목 (관심 종목 추가 {added}개)")
    return universe


def _index_members(day, market, skip, exclude_names=()):
    members = {}
    for idx in stock.get_index_ticker_list(day, market=market):
        name = stock.get_index_ticker_name(idx)
        if name in exclude_names or any(k in name for k in skip):
            continue
        try:
            tickers = stock.get_index_portfolio_deposit_file(idx, day)
        except Exception as e:
            print(f"  업종지수 {idx} {name} 실패: {e}")
            continue
        if tickers:
            members[name] = set(tickers)
        time.sleep(SLEEP)
    return members


def fetch_sector_map(day, need_kosdaq=False):
    """업종지수 구성종목으로 종목->섹터 매핑.
    한 종목이 여러 지수에 속하면 구성종목이 가장 적은(가장 구체적인) 지수를 택함.
    코스닥 섹터는 코스피와 구분되도록 '코스닥 ' 을 앞에 붙임 (사이트도 이 접두어로 구분)."""
    groups = [_index_members(day, "KOSPI", SKIP_KEYWORDS)]
    if need_kosdaq:
        kq = _index_members(day, "KOSDAQ", KOSDAQ_SKIP, exclude_names=("코스닥",))
        groups.append({f"코스닥 {n.replace('코스닥', '').strip()}": t for n, t in kq.items()})

    sector_of = {}
    for members in groups:
        for name, tickers in sorted(members.items(), key=lambda kv: len(kv[1])):
            for t in tickers:
                sector_of.setdefault(t, name)
    return sector_of


def update_stocks(conn, day, watch):
    print("종목/섹터 정보 갱신 중...")
    kospi_cap = stock.get_market_cap(day, market="KOSPI")
    kosdaq_cap = stock.get_market_cap(day, market="KOSDAQ")
    update_master(conn, kospi_cap, kosdaq_cap)

    universe = fetch_universe(conn, kospi_cap, kosdaq_cap, watch)
    need_kosdaq = any(m == "KOSDAQ" for _, m in universe.values())
    sectors = fetch_sector_map(day, need_kosdaq)
    names = dict(conn.execute("SELECT ticker, name FROM ticker_master").fetchall())
    today = dt.date.today().isoformat()
    rows = [
        (t, names.get(t) or stock.get_market_ticker_name(t), sectors.get(t, "기타"), cap, today)
        for t, (cap, _) in universe.items()
    ]
    conn.executemany(
        """INSERT INTO stocks VALUES (?,?,?,?,?)
           ON CONFLICT(ticker) DO UPDATE SET
             name=excluded.name, sector=excluded.sector,
             market_cap=excluded.market_cap, updated=excluded.updated""",
        rows,
    )
    # 이번에 빠진 종목은 목록에서만 제외 (가격 기록은 남겨 둠 → 다시 들어오면 이어서 받음)
    conn.execute("DELETE FROM stocks WHERE updated <> ?", (today,))
    conn.commit()
    print(f"  {len(rows)}종목, 섹터 {len(set(r[2] for r in rows))}개")
    return list(universe.keys())


# ---------------- 가격 ----------------

def _fetch_one(conn, t, start, end_day):
    """한 종목 기간 시세 (수정주가) → DB. 반환: 저장한 일수"""
    df = stock.get_market_ohlcv(start, end_day, t, adjusted=True)
    if df.empty:
        return 0
    rows = [
        (t, d.strftime("%Y-%m-%d"),
         float(r["시가"]) if r["시가"] > 0 else None,   # 거래정지일은 시가 0
         float(r["고가"]) if r.get("고가", 0) > 0 else None,
         float(r["저가"]) if r.get("저가", 0) > 0 else None,
         float(r["종가"]),
         float(r["거래량"]) if "거래량" in r else None,
         float(r["거래대금"]) if "거래대금" in r and r["거래대금"] == r["거래대금"] else None)
        for d, r in df.iterrows()
    ]
    conn.executemany(INSERT_PRICE, rows)
    conn.commit()
    return len(rows)


def _by_date(conn, tickers, start, end_day):
    """날짜별로 전 종목을 한 번에 받기 (하루 1번 요청). 반환: 과거를 다시 받아야 할 종목(분할·병합 등), 실패하면 None"""
    want = set(tickers)
    redo = set()
    d = dt.datetime.strptime(start, "%Y%m%d").date()
    last = dt.datetime.strptime(end_day, "%Y%m%d").date()
    while d <= last:
        if d.weekday() < 5:
            ds = d.strftime("%Y%m%d")
            try:
                df = stock.get_market_ohlcv_by_ticker(ds, market="ALL")
            except Exception as e:
                print(f"  {ds} 전 종목 시세 실패 → 종목별로 받음: {e}")
                return None
            time.sleep(SLEEP)
            if df is not None and not df.empty and not (df[["시가", "고가", "저가", "종가"]] == 0).all(axis=None):
                iso = d.isoformat()
                prev = dict(conn.execute(
                    "SELECT p.ticker, p.close FROM prices p JOIN (SELECT ticker, MAX(date) md FROM prices WHERE date < ? GROUP BY ticker) m "
                    "ON p.ticker = m.ticker AND p.date = m.md", (iso,)).fetchall())
                rows = []
                for t, r in df.iterrows():
                    if t not in want or not r["종가"]:
                        continue
                    close = float(r["종가"])
                    pc = prev.get(t)
                    # 전 종목 시세는 '그날 가격'(수정 전). 하루 가격제한폭(±30%)을 넘게 변한 종목 = 분할·병합·감자 → 과거를 수정주가로 다시 받음
                    if pc and abs(close / pc - 1) > 0.305:
                        redo.add(t)
                    pos = lambda k: float(r[k]) if k in r and r[k] > 0 else None
                    rows.append((t, iso, pos("시가"), pos("고가"), pos("저가"), close,
                                 float(r["거래량"]), float(r["거래대금"]) if "거래대금" in r else None))
                conn.executemany(INSERT_PRICE, rows)
                conn.commit()
                print(f"  {iso}: 전 종목 {len(rows)}개 한 번에 저장")
        d += dt.timedelta(days=1)
    return redo


def backfill_high_low(conn, max_req=HL_MAX_REQ):
    """예전에 받은 가격에 비어 있는 고가·저가를 날짜별 전 종목 시세로 채움 (다 채우면 할 일 없음).
    전 종목 시세는 '그날 가격'(수정 전)이라, DB 종가(수정주가)와의 비율로 맞춰서 넣음 → 분할 종목도 캔들이 맞음"""
    todo = [r[0] for r in conn.execute(
        "SELECT date FROM prices WHERE high IS NULL AND close > 0 AND date NOT IN (SELECT date FROM hl_done) "
        "GROUP BY date ORDER BY date DESC")]
    if not todo:
        return
    n = min(len(todo), max_req)
    print(f"고가·저가 채우기: 남은 {len(todo)}일 중 {n}일 (최근부터)", flush=True)
    t0, filled = time.time(), 0
    for k, iso in enumerate(todo[:n], 1):
        ds = iso.replace("-", "")
        try:
            df = stock.get_market_ohlcv_by_ticker(ds, market="ALL")
        except Exception as e:
            print(f"\n  {iso} 실패: {e} → 다음 실행 때 이어서")
            break
        time.sleep(SLEEP)
        rows = []
        if df is not None and not df.empty:
            have = dict(conn.execute("SELECT ticker, close FROM prices WHERE date=? AND high IS NULL", (iso,)).fetchall())
            for t, r in df.iterrows():
                c0 = have.get(t)
                if not c0 or not r["종가"] or not (r["고가"] > 0 and r["저가"] > 0):
                    continue
                f = c0 / float(r["종가"])
                rows.append((float(r["고가"]) * f, float(r["저가"]) * f,
                             float(r["시가"]) * f if r["시가"] > 0 else None, t, iso))
            conn.executemany("UPDATE prices SET high=?, low=?, open=COALESCE(open, ?) WHERE ticker=? AND date=? AND high IS NULL", rows)
        conn.execute("INSERT OR IGNORE INTO hl_done VALUES (?)", (iso,))
        if k % 20 == 0 or k == n:
            conn.commit()
        filled += len(rows)
        el = time.time() - t0
        sys.stdout.write(f"\r  [{'#' * int(k / n * 25)}{'.' * (25 - int(k / n * 25))}] {k / n * 100:5.1f}%  {iso}  "
                         f"{k}/{n}일 · 남은 시간 약 {el / k * (n - k) / 60:,.0f}분   ")
        sys.stdout.flush()
    conn.commit()
    print(f"\n  고가·저가 {filled:,}개 채움" + (f" · 남은 {len(todo) - n}일은 다음 실행 때" if len(todo) > n else " · 전부 완료"))


def update_prices(conn, tickers, end_day, full=False):
    """평소: 날짜별 전 종목 한 번에 (몇 초). 새 종목·분할 종목·오래 끊긴 종목·--full 만 종목별로 받음"""
    start_default = (dt.date.today() - dt.timedelta(days=365 * YEARS)).strftime("%Y%m%d")
    info = {t: conn.execute("SELECT MAX(date), COUNT(volume) FROM prices WHERE ticker=?", (t,)).fetchone()
            for t in tickers}
    # 종목별로 받아야 하는 것: --full, 처음 보는 종목, 거래량이 아직 없는 종목
    redo_full = set()
    one_by_one = [t for t in tickers if full or not info[t][0] or not info[t][1]]
    rest = [t for t in tickers if t not in set(one_by_one)]
    if rest:  # 한 달 넘게 끊긴 종목(거래정지 등)은 종목별로
        newest = max(info[t][0] for t in rest)
        cut = (dt.date.fromisoformat(newest) - dt.timedelta(days=30)).isoformat()
        stale = [t for t in rest if info[t][0] < cut]
        one_by_one += stale
        rest = [t for t in rest if info[t][0] >= cut]

    if rest:
        common = min(info[t][0] for t in rest)  # 가장 뒤처진 날짜부터
        start = (dt.date.fromisoformat(common) + dt.timedelta(days=1)).strftime("%Y%m%d")
        gap = (dt.datetime.strptime(end_day, "%Y%m%d").date() - dt.date.fromisoformat(common)).days
        if start <= end_day:
            redo = _by_date(conn, rest, start, end_day) if gap <= 120 else None
            if redo is None:  # 실패했거나 너무 오래 비었으면 종목별로
                one_by_one += rest
            elif redo:
                print(f"  분할·병합 등으로 과거 가격을 다시 받을 종목 {len(redo)}개: {', '.join(sorted(redo)[:10])}")
                redo_full.update(redo)
                one_by_one += sorted(redo)
        else:
            print("  가격: 이미 최신")

    for i, t in enumerate(one_by_one, 1):
        last = None if (full or t in redo_full) else conn.execute("SELECT MAX(date) FROM prices WHERE ticker=? AND volume IS NOT NULL",
                                              (t,)).fetchone()[0]
        start = (dt.date.fromisoformat(last) + dt.timedelta(days=1)).strftime("%Y%m%d") if last else start_default
        if start > end_day:
            continue
        try:
            n = _fetch_one(conn, t, start, end_day)
        except Exception as e:
            print(f"  [{i}/{len(one_by_one)}] {t} 실패: {e}")
            continue
        if n:
            print(f"  [{i}/{len(one_by_one)}] {t} +{n}일")
        time.sleep(SLEEP)


# ---------------- 실행 ----------------

def step(name, fn):
    """한 단계가 실패해도 나머지는 계속"""
    try:
        return fn()
    except Exception as e:
        print(f"{name} 실패: {type(e).__name__}: {e}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true", help="가격 전체 다시 받기")
    args = ap.parse_args()

    def lazy(module, func, *a):   # 모듈 하나가 고장 나도 나머지 단계는 돌도록 그때그때 import
        return lambda: getattr(__import__(module), func)(*a)

    step("리포트 버튼 설정", lazy("publish_site", "setup_actions"))
    conn = db.connect()
    day = stock.get_nearest_business_day_in_a_week()  # 'YYYYMMDD'
    day = settled_day(day)
    print(f"기준일: {day}")
    watch = watchlist()
    tickers = update_stocks(conn, day, watch)
    update_prices(conn, tickers, day, full=args.full)
    step("리포트 업데이트", lazy("reports", "run"))
    step("수급 업데이트", lazy("flows", "update_all", conn, day, watch))
    folder = os.getenv("DRIVE_EXPORT_DIR", "").strip()   # DB 백업 (구글 드라이브 동기화 폴더 등)
    if folder:
        step("DB 백업", lambda: print(f"드라이브 폴더로 복사 완료: {db.export_copy(conn, folder)}"))
    conn.close()

    try:  # 사이트(GitHub Pages) 데이터 갱신 — .env 에 GITHUB_TOKEN 이 있을 때만
        import publish_site
        publish_site.main()
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"사이트 올리기 실패: {e}")
        print("(이 화면을 캡처해 주세요. 같은 내용이 last_run.log 에도 저장돼요.)")
        sys.exit(1)
    # 예전 날짜 고가·저가 채우기는 사이트를 올린 뒤에 (기다리지 않게). 다 채우면 저절로 건너뜀
    conn = db.connect()
    step("고가·저가 채우기", lambda: backfill_high_low(conn))
    conn.close()
    print("완료")


# ---------------- 자동 실행: 장 끝날 때까지 기다리기 · 겹쳐 돌지 않기 · 컴퓨터 켜면 자동 실행 ----------------

READY_AT = (16, 0)   # 평일 이 시각(한국) 전이면 기다렸다가 실행 (15:30 장 마감 → KRX 자료가 다 나오는 시간)


def _kst():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).replace(tzinfo=None)


def up_to_date():
    """마지막으로 끝까지 돈 게 '가장 최근 장 마감 자료가 나온 시각(평일 16시)' 뒤면 받을 게 없음 → True.
    (같은 날 kospi.bat 을 여러 번 눌러도 KRX 로그인·전 종목 갱신·사이트 만들기를 다시 안 함. 다시 하려면 --force)"""
    try:
        last = dt.datetime.strptime(open(os.path.join(HERE, ".last_full")).read().strip(), "%Y-%m-%d %H:%M")
    except (OSError, ValueError):
        return False
    now = _kst()
    point = now.replace(hour=READY_AT[0], minute=READY_AT[1], second=0, microsecond=0)
    if now < point:
        point -= dt.timedelta(days=1)
    while point.weekday() >= 5:
        point -= dt.timedelta(days=1)
    if last >= point:
        print(f"이미 최신이에요 (마지막 업데이트 {last:%m-%d %H:%M}, 그 뒤로 장 마감 없음) → 데이터 받기는 건너뛰어요.")
        return True
    return False


def settled_day(day):
    """평일 16시(한국) 전에는 오늘 값이 아직 덜 끝났으니 직전 거래일까지만 받음 (장 끝난 뒤 18시 실행이 오늘 것을 받음)"""
    now = _kst()
    if now.weekday() >= 5 or (now.hour, now.minute) >= READY_AT or day != now.strftime("%Y%m%d"):
        return day
    prev = (now - dt.timedelta(days=1)).strftime("%Y%m%d")
    try:
        p = stock.get_nearest_business_day_in_a_week(prev)
    except TypeError:   # 날짜를 못 받는 버전 → 주말만 건너뜀
        d = now - dt.timedelta(days=1)
        while d.weekday() >= 5:
            d -= dt.timedelta(days=1)
        p = d.strftime("%Y%m%d")
    print(f"아직 장이 안 끝나서 오늘({day}) 대신 직전 거래일({p})까지 받아요.")
    return p


def _alive(pid):
    """그 번호의 프로그램이 아직 살아 있나 (Windows·그 밖)"""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if os.name == "nt":
        import ctypes
        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)   # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ctypes.windll.kernel32.GetExitCodeProcess(h, ctypes.byref(code))
        ctypes.windll.kernel32.CloseHandle(h)
        return code.value == 259   # STILL_ACTIVE
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def single_run():
    """다른 창(컴퓨터 켤 때 자동 실행 등)에서 이미 돌고 있으면 그게 끝날 때까지 기다렸다가 True.
    표시만 남고 프로그램이 없으면(창을 강제로 닫은 경우) 무시하고 이번에 돌림"""
    lock = os.path.join(HERE, ".running")
    try:
        if os.path.exists(lock):
            pid = open(lock).read().strip()
            if _alive(pid) and pid != str(os.getpid()):
                print("다른 창(작업 표시줄에 작게 내려간 창)에서 업데이트가 이미 돌고 있어요 → 끝날 때까지 기다려요...", flush=True)
                t0 = time.time()
                while os.path.exists(lock) and _alive(pid) and time.time() - t0 < 3 * 3600:
                    if sys.__stdout__.isatty():
                        sys.__stdout__.write(f"\r  기다리는 중 {int((time.time() - t0) // 60)}분   ")
                        sys.__stdout__.flush()
                    time.sleep(10)
                print("\n다른 창의 업데이트가 끝났어요.")
                return True
        open(lock, "w").write(str(os.getpid()))
        import atexit
        atexit.register(lambda: os.path.exists(lock) and open(lock).read().strip() == str(os.getpid()) and os.remove(lock))
    except OSError:
        pass
    return False


def setup_claude_code():
    """Claude Code 로 이 폴더를 분석할 때 읽는 안내(CLAUDE.md)와 메모 폴더(notes/). 안내는 저장소 것(kospi_claude.md)으로 맞춤"""
    src, dst = os.path.join(HERE, "kospi_claude.md"), os.path.join(HERE, "CLAUDE.md")
    if os.path.exists(src):
        new = open(src, encoding="utf-8").read()
        if not os.path.exists(dst) or open(dst, encoding="utf-8").read() != new:
            open(dst, "w", encoding="utf-8").write(new)
    notes = os.path.join(HERE, "notes")
    os.makedirs(os.path.join(notes, "종목"), exist_ok=True)
    idx = os.path.join(notes, "INDEX.md")
    if not os.path.exists(idx):
        open(idx, "w", encoding="utf-8").write("# 내 투자 메모 (Claude 가 대화 때마다 읽고 고침)\n\n## 관점·원칙\n\n## 보유·관심 종목\n\n## 최근 결론\n")


def ensure_autostart():
    """Windows: 컴퓨터 켜고 로그인하면 kospi_update.bat 자동 실행 + 매일 18시 실행. 없을 때만 한 번 만들어 둠 (관리자 권한 필요 없음)"""
    if os.name != "nt":
        return
    import subprocess
    bat = os.path.join(HERE, "kospi_update.bat")
    has = lambda name: subprocess.run(["schtasks", "/Query", "/TN", name], capture_output=True).returncode == 0
    startup = os.path.join(os.environ.get("APPDATA", ""), r"Microsoft\Windows\Start Menu\Programs\Startup")
    if not has("kospi_update_logon") and os.path.isdir(startup):
        # 진행 상황이 창에 보이게 (kospi_update.bat 은 출력이 update.log 로만 가서 창이 비어 보였음)
        auto = os.path.join(HERE, "kospi_auto.cmd")
        body = (f'@echo off\r\ntitle kospi 자동 업데이트 (끝나면 저절로 닫혀요)\r\ncd /d "{HERE}"\r\nset PYTHONUTF8=1\r\n'
                f'"{sys.executable}" -u updater.py\r\n"{sys.executable}" -u collect.py\r\nexit\r\n')   # exit: start 로 연 창은 안 닫혀서 (2026-12-05)
        f = os.path.join(startup, "kospi_update.cmd")
        start = f'@echo off\r\ntimeout /t 90 /nobreak >nul\r\nstart "kospi" /min "{auto}"\r\n'
        for path, text in ((auto, body), (f, start)):
            try:
                cur = open(path, encoding="mbcs", newline="").read() if os.path.exists(path) else None
            except Exception:
                cur = None
            if cur != text:
                with open(path, "w", encoding="mbcs", newline="") as w:
                    w.write(text)
                if path == f and cur is None:
                    print("자동 실행 등록: 컴퓨터를 켜고 로그인하면 데이터 업데이트가 저절로 돌아요 (시작프로그램)")
    # 사이트 [Claude에게 묻기] ↔ Claude Code 연결 프로그램: 이제 로그인 때 켜지 않고, 사이트에서 누를 때 kospi-ask:// 로 켜짐
    # (2026-12-05 사용자 요청). 여기서는 주소 등록·시작프로그램 빼기만, 옛 버전이 켜져 있으면 새 버전으로 바꿔 켬
    try:
        import ask_server
        if hasattr(ask_server, "setup_launch"):
            ask_server.setup_launch()
        if ask_server.running() and ask_server.start_background():
            print("사이트 ↔ Claude Code 연결 프로그램을 새 버전으로 바꿔 켬")
    except ImportError:
        pass
    if not has("kospi_update_1800"):
        r = subprocess.run(["schtasks", "/Create", "/TN", "kospi_update_1800", "/TR", f'"{bat}"', "/SC", "DAILY", "/ST", "18:00", "/F"], capture_output=True)
        if r.returncode == 0:
            print("자동 실행 등록: 매일 18시")


if __name__ == "__main__":
    if single_run():
        sys.exit(0)
    step("자동 실행 등록", ensure_autostart)
    step("Claude Code 안내 파일", setup_claude_code)
    if "--now" in sys.argv:
        sys.argv.remove("--now")
    force = "--force" in sys.argv
    if force:
        sys.argv.remove("--force")
    if not force and up_to_date():
        sys.exit(0)
    main()
    try:
        open(os.path.join(HERE, ".last_full"), "w").write(_kst().strftime("%Y-%m-%d %H:%M"))
    except OSError:
        pass
