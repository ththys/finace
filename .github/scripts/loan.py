"""증권사 주식담보대출·신용융자 금리 이벤트 소식 → cal/loan.json (Actions loan.yml 이 매일)
구글 뉴스 RSS(키 없음)로 몇 가지 검색어를 찾아 제목에 '대출/신용' + '이벤트/우대/인하' 가 있는 것만 남김.
처음 본 날(first)은 계속 유지해서 사이트가 '새 소식'을 표시함. 개인 정보 없음."""
import datetime as dt
import email.utils
import json
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

QUERIES = ["주식담보대출 이벤트", "주식담보대출 금리 우대", "신용융자 우대금리 이벤트", "신용융자 금리 인하 증권", "담보대출 금리 이벤트 증권사", "증권 대출 갈아타기 금리"]
BROKERS = ["미래에셋", "한국투자", "한투", "키움", "삼성증권", "NH투자", "KB증권", "신한투자", "하나증권", "메리츠", "대신", "LS증권", "토스증권", "카카오페이증권",
           "우리투자", "한화투자", "다올", "BNK", "DB증권", "DB금융", "유진", "교보", "현대차증권", "IBK", "SK증권", "iM증권", "하이투자", "한양증권", "부국", "유안타", "상상인", "케이프", "신영", "흥국", "리딩", "코리아에셋"]
NEED_A = re.compile(r"담보대출|담보융자|신용융자|신용공여|주식대출|매담대|신용·")
NOT = re.compile(r"부동산|주택|주담대|전세|아파트|사업자|은행|카뱅|저축|보험|카드|캐피탈|베트남|호치민|중국|미국")
NEED_B = re.compile(r"이벤트|우대|인하|낮춰|할인|무이자|갈아타|0%|프로모션")
RATE = re.compile(r"(?:연\s*)?(\d{1,2}(?:\.\d{1,2})?)\s*%")
now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
today = now.strftime("%Y-%m-%d")
PATH = os.path.join(os.path.dirname(__file__), "..", "..", "cal", "loan.json")


def fetch(q):
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": q + " when:60d", "hl": "ko", "gl": "KR", "ceid": "KR:ko"})
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    root = ET.fromstring(urllib.request.urlopen(req, timeout=30).read())
    for it in root.iter("item"):
        t = (it.findtext("title") or "").strip()
        src = (it.findtext("source") or "").strip()
        if src and t.endswith(" - " + src):
            t = t[: -len(" - " + src)]
        try:
            d = email.utils.parsedate_to_datetime(it.findtext("pubDate")).astimezone(now.tzinfo).strftime("%Y-%m-%d")
        except Exception:
            d = today
        yield {"t": t, "d": d, "src": src, "url": it.findtext("link") or ""}


def ok(t):   # 증권사 주식 대출 금리 소식만 (은행·부동산 대출 기사 빼기)
    return bool(NEED_A.search(t) and NEED_B.search(t) and not NOT.search(t) and ("증권" in t or any(b in t for b in BROKERS)))


def key(t):
    return re.sub(r"[^0-9A-Za-z가-힣%.]", "", t)[:40]


try:
    old = json.load(open(PATH, encoding="utf-8"))
except Exception:
    old = {"items": []}
seen = {key(x["t"]): x for x in old.get("items", [])}
errors, found = [], {}
for q in QUERIES:
    try:
        for x in fetch(q):
            if not ok(x["t"]):
                continue
            k = key(x["t"])
            if k in found:
                continue
            br = next((b for b in BROKERS if b in x["t"]), None)
            rates = [float(r) for r in RATE.findall(x["t"]) if 0 < float(r) < 15]
            x |= {"broker": br, "rate": min(rates) if rates else None, "first": seen.get(k, {}).get("first", today)}
            found[k] = x
    except Exception as e:
        errors.append(f"{q}: {e!r}"[:200])
# 예전에 찾은 것도 90일은 남겨 둠 (검색 결과에서 빠져도)
cut = (now - dt.timedelta(days=90)).strftime("%Y-%m-%d")
for k, x in seen.items():
    if k not in found and x.get("d", "") >= cut and ok(x["t"]):
        found[k] = x
items = sorted((x for x in found.values() if x.get("d", "") >= cut), key=lambda x: (x["d"], x["first"]), reverse=True)[:120]
if not items and errors:
    raise SystemExit("검색 실패: " + "; ".join(errors))
same = [(x["t"], x["d"]) for x in items] == [(x["t"], x["d"]) for x in old.get("items", [])]
if not same:
    json.dump({"updated": now.strftime("%Y-%m-%d %H:%M"), "items": items, "errors": errors}, open(PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print(len(items), "건", "(변화 없음)" if same else "(저장)", errors)
