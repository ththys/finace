"use strict";
/* 목록 화면: 스크리너 · 관심종목 · 리포트(목표가 레이더) */

/* ---------------- 리포트 (집 PC·GitHub Actions 가 받아 Firebase state/reports 에 둔 목록) ---------------- */
/** 받은 목록에 종목 이름과 '같은 증권사의 직전 목표가·의견'을 붙임 (저장된 건 사실만: nid·날짜·종목·증권사·제목·의견·목표가·PDF) */
function prepReports(rows) {
  const last = {};
  [...rows].sort((a, b) => (a.date || "").localeCompare(b.date || "") || String(a.nid).localeCompare(String(b.nid))).forEach(r => {
    const p = last[r.t + "|" + r.broker] ||= {};
    r.prev_tp = p.tp ?? null; r.prev_op = p.op ?? null; if (r.tp) p.tp = r.tp; if (r.op) p.op = r.op;
    r.n = S.byT[r.t]?.n || FB.watch[r.t]?.name || r.n || r.t; });
  return rows;
}
/** 그 종목들 리포트, 최신순. 상승여력은 지금 가격 기준 */
async function reportsFor(ts) {
  const U = await universe().catch(() => null);
  return (S.reports || []).filter(r => ts.includes(r.t))
    .map(r => ({ ...r, upside: r.tp && U?.byT[r.t]?.p ? (r.tp / U.byT[r.t].p - 1) * 100 : null }))
    .sort((x, y) => (y.date || "").localeCompare(x.date || "") || String(y.nid).localeCompare(String(x.nid)));
}
function reportItem(r) {
  const ch = r.tp && r.prev_tp && r.tp !== r.prev_tp ? (r.tp > r.prev_tp ? `<span class="chip up">목표가 ▲ ${fmtNum(r.prev_tp)}→${fmtNum(r.tp)}</span>` : `<span class="chip down">목표가 ▼ ${fmtNum(r.prev_tp)}→${fmtNum(r.tp)}</span>`)
    : r.tp ? `<span class="chip">목표가 ${fmtNum(r.tp)}</span>` : "";
  return `<li><div class="meta"><span class="num">${esc(r.date)}</span><span>${esc(r.broker || "")}</span>
      <a href="#" data-stock="${esc(r.t)}" onclick="openStock('${esc(r.t)}');return false">${esc(r.n)}</a></div>
    <div class="t"><a href="https://stock.naver.com/research/company/${esc(r.nid)}" target="_blank" rel="noopener">${esc(r.title)}</a></div>
    <div class="meta">${r.op ? `<span class="chip">${esc(r.op)}</span>` : ""}${ch}${r.upside != null ? `<span>상승여력 <b class="num ${cls(r.upside)}">${fmtPct(r.upside, 1)}</b></span>` : ""}
      ${r.pdf ? `<a href="${esc(r.pdf)}" target="_blank" rel="noopener">PDF</a>` : ""}</div></li>`;
}

/* ---------------- 관심종목 ---------------- */
function viewWatch(app) {
  app.innerHTML = `<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:16px">
    <div><div class="kicker">관심종목</div><h2>내가 표시한 종목 한눈에</h2>
      <p class="small muted">종목 차트에서 ☆ 를 누르면 여기 모여요. 투자일지와 같은 계정이고, 관심종목의 네이버 리포트는 리포트 메뉴에 모여요.</p></div>
    <div id="pbar"></div><div id="wbody"><p class="loading">불러오는 중…</p></div></div>`;
  let curStart = null;
  const go = () => curStart && renderWatch(curStart);
  FB.listeners = [go];
  $("#pbar").replaceWith(periodBar(start => { curStart = start; FB.ready.then(go); }));
}
async function renderWatch(start) {
  const el = $("#wbody"); if (!el) return;
  if (!FB.enabled) { el.innerHTML = `<div class="empty">로그인 기능을 불러오지 못했어요. 새로고침해 주세요.</div>`; return; }
  if (!FB.user) { el.innerHTML = `<div class="empty">관심종목을 보려면 <button class="act" onclick="fbLogin()">구글 로그인</button></div>`; return; }
  const allW = Object.keys(FB.watch).filter(t => FB.watch[t].favorite || FB.watch[t].track_reports);
  const groups = [...new Set(allW.map(t => FB.watch[t].group).filter(Boolean))].sort();
  let g = store.get("wgroup", ""); if (g && g !== "_none" && !groups.includes(g)) g = "";
  const ts = allW.filter(t => !g || (g === "_none" ? !FB.watch[t].group : FB.watch[t].group === g));
  if (!allW.length) { el.innerHTML = `<div class="empty">${FB.err ? "읽기 실패: " + esc(FB.err) : "아직 관심종목이 없어요. 종목 차트에서 ☆ 를 눌러 추가하세요."}</div>`; return; }
  const all = S.stocks.map(s => s.t);
  const [pd, rdd, p1, M] = await Promise.all([periodData(start, all), recentDD(ts), loadRange(isoMinus(S.meta.asof, 10)), loadX("macro").catch(() => null)]);
  const secT = {}; S.stocks.forEach(s => (secT[s.s] ||= []).push(s.t));
  const secIdx = {}, prev = {};
  Object.values(LIVE_IDX).forEach(k => { if (M?.[k]) prev[k] = M[k].v.at(-1); });
  ts.forEach(t => { const r = ffill(p1.series(t)); if (r.at(-1)) prev[t] = r.at(-1); });
  clearInterval(S.liveTm);
  let L = null, liveErr = "";
  try { L = await livePrices(ts, prev); } catch (e) { liveErr = e.message; }
  if (!document.body.contains(el)) return;
  const rows = ts.map(t => {
    const s = S.byT[t], w = FB.watch[t], x = pd.s[t], q = rdd[t] || {};
    const raw = ffill(p1.series(t)), d1 = raw.length > 1 && raw.at(-2) ? (raw.at(-1) / raw.at(-2) - 1) * 100 : null;
    if (!s || !x) return { id: t, n: w.name || t, s: s?.s || "수집 전", miss: true, fav: w.favorite, trk: w.track_reports, grp: w.group, p: L?.[t]?.p ?? null, d1: L?.[t]?.d1 ?? null };
    const v = ffill(x.v), ret = (v.at(-1) - 1) * 100;
    const si = secIdx[s.s] ||= capIndex(pd, secT[s.s]);
    return { id: t, n: s.n, s: s.s, d1, ret, vs: si ? ret - (si.at(-1) - 1) * 100 : null, mdd: ddStats(v, pd.d).mdd,
      m20: q.mdd20, m60: q.mdd60, cur: q.cur60, p: x.last, base: x.base, fav: w.favorite, trk: w.track_reports, grp: w.group };
  });
  const applyLive = () => rows.forEach(r => { const q = L?.[r.id]; if (!q) return; r.p = q.p; if (q.d1 != null) r.d1 = q.d1; if (r.base) r.ret = (q.p / r.base - 1) * 100; });
  applyLive();
  // 지수: 기준일 = 100 으로 맞춤
  const idx = Object.entries({ IDX_KOSPI: "코스피", IDX_KOSDAQ: "코스닥" }).map(([k, nm]) => {
    const ser = M?.[k]; if (!ser) return null;
    let j = -1; const vals = pd.d.map(d => { while (j + 1 < ser.d.length && ser.d[j + 1] <= d) j++; return j >= 0 ? ser.v[j] : null; });
    const base = vals[0]; if (!base) return null;
    return { k, nm, base, last: ser.v.at(-1), data: vals.map(x => x == null ? null : x / base * 100) };
  }).filter(Boolean);
  const strip = () => {
    const items = idx.map(o => { const q = L?.[o.k], p = q?.p ?? o.last, ch = q?.d1 ?? (o.data.length > 1 ? (o.data.at(-1) / o.data.at(-2) - 1) * 100 : null);
      return `<span><b>${o.nm}</b> <span class="num">${p.toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> <span class="num ${cls(ch)}">${fmtPct(ch)}</span></span>`; });
    const st = L ? `<span class="muted">실시간 ${L._at}${marketOpen() ? " · 30초마다 갱신" : " · 장 마감"}</span>`
      : `<span class="muted">실시간 가격을 못 받았어요 (${esc(liveErr)}) · ${S.meta.asof} 종가</span>`;
    return `<div class="small" style="display:flex;flex-wrap:wrap;gap:6px 16px;align-items:baseline">${items.join("")}${st}</div>`;
  };
  destroyCharts();
  el.innerHTML = `<div class="tabs" id="wg" style="margin-bottom:10px">${[["", `전체 ${allW.length}`], ...groups.map(x => [x, `${x} ${allW.filter(t => FB.watch[t].group === x).length}`]), ["_none", "그룹 없음"]]
      .map(([k, l]) => `<button data-k="${esc(k)}" class="${k === g ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
    <div id="wlive" style="margin-bottom:10px">${strip()}</div>
    <div class="chart" style="margin-bottom:14px"><h3>비교 <small>기준일 ${pd.baseDate} = 100 · 점선은 지수 · 범례를 누르면 켜고 꺼요 · 선이나 아래 표에 마우스를 올리면 그 종목만 진하게</small></h3><div id="wc"></div></div>
    <datalist id="grplist">${groups.map(x => `<option value="${esc(x)}">`).join("")}</datalist>
    <div id="wt"></div><p class="small muted" style="margin-top:8px">현재가·오늘은 장중엔 네이버 실시간 시세, 못 받으면 마지막 종가. 그룹 칸에 이름을 쓰면 묶여요 (예: 반도체, 장기보유). 현재 낙폭은 최근 60거래일 고점 대비. '수집 전' 종목은 집 PC가 다음 업데이트 때 가격을 받아와요.</p>`;
  tabsBind("#wg", k => { store.set("wgroup", k); renderWatch(start); });
  // 차트: 평일이고 오늘 데이터가 아직 없으면 실시간 값으로 오늘 점을 이어 붙임
  const wd = new Date(Date.now() + 9 * 3600e3).getUTCDay(), addToday = L && wd >= 1 && wd <= 5 && kstToday() > pd.d.at(-1);
  const dd = addToday ? [...pd.d, kstToday()] : pd.d;
  const live = rows.filter(r => !r.miss).sort((x, y) => (y.ret ?? -1e9) - (x.ret ?? -1e9)).slice(0, 16);
  const ser = live.map((r, i) => { const v = ffill(pd.s[r.id].v).map(x => x == null ? null : x * 100);
    if (addToday) v.push(L[r.id] ? L[r.id].p / r.base * 100 : v.at(-1));
    return { label: r.n, data: v, color: `hsl(${(i * 137.5) % 360} 55% ${isDark() ? 65 : 42}%)`, width: 1.6 }; });
  idx.forEach((o, i) => { const v = [...o.data]; if (addToday) v.push(L[o.k] ? L[o.k].p / o.base * 100 : v.at(-1));
    ser.push({ label: o.nm, data: v, color: i ? css("--sub") : css("--ink"), width: 2.2, dash: [6, 4] }); });
  const wu = ser.length ? lineChart($("#wc"), dd, ser, { ref: 100, height: 280, focus: true }) : null;
  if (!wu) $("#wc").innerHTML = `<p class="small muted">이 그룹엔 가격이 있는 종목이 없어요</p>`;
  $("#wt").addEventListener("change", async e => { const inp = e.target.closest("input.grp"); if (!inp) return;
    const t = inp.dataset.t, val = inp.value.trim();
    try { await FB.F.setDoc(FB.F.doc(FB.db, "watchlist", t), { group: val }, { merge: true }); FB.watch[t] = { ...FB.watch[t], group: val }; renderWatch(start); }
    catch (err) { inp.style.borderColor = "var(--up)"; inp.title = "저장 실패: " + err.message; } });
  const tbl = sortableTable($("#wt"), [
    { k: "n", l: "종목", f: r => `<td class="name">${r.fav ? "★ " : ""}${esc(r.n)}<small>${r.id} · ${esc(r.s)}</small></td>` },
    { k: "grp", l: "그룹", f: r => `<td><input class="grp" list="grplist" data-t="${r.id}" value="${esc(r.grp || "")}" placeholder="–" onclick="event.stopPropagation()" aria-label="그룹"></td>` },
    { k: "p", l: "현재가", f: r => `<td>${fmtNum(r.p)}</td>` },
    { k: "d1", l: "오늘", f: r => pctCell(r.d1, 8) },
    { k: "ret", l: "기간 수익률", f: r => pctCell(r.ret, 40) },
    { k: "vs", l: "섹터 대비", f: r => pctCell(r.vs, 30) },
    { k: "mdd", l: "기간 MDD", f: r => `<td class="down">${fmtPct(r.mdd)}</td>` },
    { k: "m20", l: "20일 MDD", f: r => `<td class="down">${fmtPct(r.m20)}</td>` },
    { k: "m60", l: "60일 MDD", f: r => `<td class="down">${fmtPct(r.m60)}</td>` },
    { k: "cur", l: "현재 낙폭", f: r => `<td class="${r.cur < -0.005 ? "down" : ""}">${fmtPct(r.cur)}</td>` },
  ], rows, { key: "ret", onRow: r => !r.miss && openStock(r.id) });
  // 표에서 종목에 마우스를 올리면 차트에서 그 선만 진하게
  const wt = $("#wt");
  wt.addEventListener("mouseover", e => { const tr = e.target.closest("tbody tr"); if (!wu || !tr) return;
    const nm = rows.find(r => r.id === tr.dataset.id)?.n, i = wu.series.findIndex(sr => sr.label === nm);
    if (i > 0 && wu.series[i].show) wu.setSeries(i, { focus: true }); });
  wt.addEventListener("mouseleave", () => wu && wu.setSeries(null, { focus: false }));
  if (L && marketOpen()) S.liveTm = setInterval(async () => {
    if (!document.body.contains(el) || !$("#wlive")) return clearInterval(S.liveTm);
    if (!marketOpen() || document.hidden) return;
    try { L = await livePrices(ts, prev); } catch { return; }
    applyLive(); $("#wlive").innerHTML = strip();
    if (!document.activeElement?.matches("input.grp")) tbl.draw();
  }, 30000);
}

/* ---------------- 스크리너 ---------------- */
/* [키, 이름, 단위, 묶음, 설명]. 묶음 "main" = 늘 보이는 조건, 나머지는 [조건 더 보기] 안 */
const SF = [
  ["cap", "시총", "억", "main", "시가총액 (억 원)"], ["val", "거래대금", "억", "main", "오늘 거래대금 (억 원)"],
  ["d1", "오늘", "%", "main", "오늘 등락률"], ["m1", "1개월", "%", "main", "최근 21거래일 수익률"],
  ["per", "PER", "배", "main", "주가 ÷ 주당순이익. 적자 회사는 값이 없어서 빠져요"], ["pbr", "PBR", "배", "main", "주가 ÷ 주당순자산. 1 아래면 장부가보다 싸요"],
  ["div", "배당수익률", "%", "main", "주당 배당금 ÷ 주가"], ["roe", "ROE", "%", "main", "PBR ÷ PER 로 계산한 자기자본이익률"],
  ["w1", "1주", "%", "수익률", "최근 5거래일 수익률"], ["m3", "3개월", "%", "수익률", "최근 63거래일 수익률"], ["ytd", "YTD", "%", "수익률", "올해 수익률"],
  ["vs1m", "섹터 대비 1개월", "%p", "수익률", "1개월 수익률에서 같은 섹터 평균을 뺀 값"], ["mom12", "12-1개월 모멘텀", "%", "수익률", "1년 전부터 한 달 전까지의 수익률"],
  ["dHi", "52주 고점 대비", "%", "위치·위험", "고점에서 10% 아래면 -10"], ["mdd20", "20일 MDD", "%", "위치·위험", "최근 20일 안에서 가장 크게 빠진 폭 (마이너스 값)"],
  ["sd", "변동성(연환산)", "%", "위치·위험", "최근 6개월 하루 등락 폭을 1년 기준으로 바꾼 값"], ["vr", "거래량 배수", "배", "위치·위험", "오늘 거래량 ÷ 최근 20일 평균"],
  ["over", "매물대 위 비중", "%", "위치·위험", "최근 1년 거래량 중 지금보다 비싸게 거래된 비율. 낮을수록 위에 매물이 적어요"],
  ["fAll", "멀티팩터 점수", "점", "점수 (0~100, 높을수록 좋음)", "밸류·모멘텀·퀄리티·저변동 점수의 평균"], ["fV", "밸류 점수", "점", "점수 (0~100, 높을수록 좋음)", "PER·PBR 이 쌀수록 높음"],
  ["fM", "모멘텀 점수", "점", "점수 (0~100, 높을수록 좋음)", "12-1개월 수익률이 높을수록 높음"], ["fQ", "퀄리티 점수", "점", "점수 (0~100, 높을수록 좋음)", "ROE 가 높을수록 높음"],
  ["fL", "저변동 점수", "점", "점수 (0~100, 높을수록 좋음)", "주가가 덜 출렁일수록 높음"]];
const SB = [["a20", "20일선 위"], ["a60", "60일선 위"], ["a200", "200일선 위"], ["align", "정배열(20>60>120)"]];
const SPRESET = [
  ["신고가 근처", { dHi: { min: -3 }, val: { min: 30 } }],
  ["거래량 급증", { vr: { min: 3 }, val: { min: 50 }, d1: { min: 0 } }],
  ["강한 종목 눌림목", { m3: { min: 20 }, dHi: { min: -25, max: -8 }, cap: { min: 1000 }, a60: true }],
  ["낙폭과대", { mdd20: { max: -25 }, cap: { min: 1000 } }],
  ["매물 가벼움", { over: { max: 10 }, cap: { min: 1000 }, a20: true }],
  ["정배열 + 섹터보다 강함", { align: true, vs1m: { min: 5 }, cap: { min: 1000 } }],
  ["저PBR 고배당", { pbr: { min: 0.01, max: 1 }, div: { min: 3 }, cap: { min: 1000 } }],
  ["저PER 성장", { per: { min: 0.01, max: 12 }, m3: { min: 10 }, cap: { min: 1000 } }],
  ["퀀트: 멀티팩터 상위", { fAll: { min: 75 }, cap: { min: 1000 } }],
  ["퀀트: 밸류+모멘텀", { fV: { min: 70 }, fM: { min: 70 }, cap: { min: 1000 } }],
  ["퀀트: 싸고 돈 잘 버는 (마법공식형)", { fV: { min: 70 }, fQ: { min: 70 }, cap: { min: 1000 } }],
  ["퀀트: 저변동 우량", { fL: { min: 80 }, fQ: { min: 60 }, cap: { min: 3000 } }],
];
/** 지금 걸린 조건 목록 [{id, l(글), test(종목), drop(조건 → 그 조건을 뺀 조건)}] — 거르기·칩·'빼면 몇 종목' 이 같이 씀 */
function screenConds(f) {
  const n = x => x.toLocaleString("ko-KR", { maximumFractionDigits: 2 }), out = [];
  const add = (id, l, test) => out.push({ id, l, test, drop: o => { const c = { ...o }; delete c[id]; return c; } });
  if (f.mk && f.mk !== "ALL") add("mk", f.mk === "KOSPI" ? "코스피" : "코스닥", r => r.m === f.mk);
  if (f.sec) add("sec", f.sec, r => r.s === f.sec);
  if (f.q) add("q", `이름 '${f.q}'`, r => r.n.toLowerCase().includes(f.q.toLowerCase()));
  SF.forEach(([k, l, u]) => { const c = f[k]; if (!c || (c.min == null && c.max == null)) return;
    add(k, c.min != null && c.max != null ? `${l} ${n(c.min)}~${n(c.max)}${u}` : c.min != null ? `${l} ${n(c.min)}${u} 이상` : `${l} ${n(c.max)}${u} 이하`,
      r => r[k] != null && (c.min == null || r[k] >= c.min) && (c.max == null || r[k] <= c.max)); });
  SB.forEach(([k, l]) => f[k] && add(k, l, r => r[k] === true));
  return out;
}
/** 검색되는 고르기 칸. items [{v, l, sub}] 를 돌려주는 함수를 받음. 글자를 치면 그 글자가 든 것만 (띄어쓰기·가운뎃점 무시), ↑↓ Enter Esc */
function comboBox(box, { all, items, value = "", label, onPick }) {
  const norm = s => s.toLowerCase().replace(/[\s·.,/]/g, "");
  box.classList.add("combo");
  box.innerHTML = `<input type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-label="${esc(label)}" autocomplete="off" spellcheck="false"><button type="button" tabindex="-1" aria-label="목록 열기">▾</button><div class="combolist" role="listbox" hidden></div>`;
  const inp = box.querySelector("input"), list = box.querySelector(".combolist"), arrow = box.querySelector("button");
  let cur = value, hits = [], at = 0;
  const show = () => { inp.value = cur ? items().find(x => x.v === cur)?.l ?? cur : ""; inp.placeholder = all; box.classList.toggle("set", !!cur); };
  const close = () => { list.hidden = true; inp.setAttribute("aria-expanded", "false"); show(); };
  const mark = l => { const q = inp.value.trim(), i = q ? l.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 || list.dataset.all ? esc(l) : esc(l.slice(0, i)) + "<mark>" + esc(l.slice(i, i + q.length)) + "</mark>" + esc(l.slice(i + q.length)); };
  const draw = (showAll = false) => {
    const ws = showAll ? [] : inp.value.split(/[ ·,/]+/).map(norm).filter(Boolean), q = ws.length; if (showAll) list.dataset.all = 1; else delete list.dataset.all;
    hits = [...(q ? [] : [{ v: "", l: all }]), ...items().filter(x => ws.every(w => norm(x.l).includes(w)))];
    at = Math.max(0, showAll ? hits.findIndex(x => x.v === cur) : 0);
    list.innerHTML = hits.map((x, i) => `<div role="option" data-i="${i}" class="${i === at ? "at" : ""}${x.v === cur ? " cur" : ""}"><span>${mark(x.l)}</span><small>${x.sub ?? ""}</small></div>`).join("") || `<div class="none">'${esc(inp.value.trim())}' 이(가) 들어간 항목이 없어요</div>`;
    list.hidden = false; inp.setAttribute("aria-expanded", "true"); list.querySelector(".at")?.scrollIntoView({ block: "nearest" });
  };
  const pick = x => { if (!x) return; cur = x.v; close(); onPick(cur); };
  inp.onfocus = () => { inp.select(); draw(true); };
  inp.onclick = () => { if (list.hidden) draw(true); };
  inp.oninput = e => { e.stopPropagation(); draw(); };
  inp.onchange = e => e.stopPropagation();
  inp.onblur = () => close();
  let wait = false;   // 한글 조합 중에 Enter 를 누르면 글자가 끝난 뒤 고름 (Enter 를 두 번 안 눌러도 되게)
  inp.addEventListener("compositionend", () => { if (wait) { wait = false; setTimeout(() => { draw(); pick(hits[at]); }); } });
  inp.onkeydown = e => { if (e.isComposing) { if (e.key === "Enter") wait = true; return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (list.hidden) return draw(true); if (!hits.length) return;
      at = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      list.querySelectorAll("[data-i]").forEach((d, i) => d.classList.toggle("at", i === at)); list.querySelector(".at")?.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter") { e.preventDefault(); if (!list.hidden) pick(hits[at]); }
    else if (e.key === "Escape" && !list.hidden) { e.stopPropagation(); close(); } };
  list.onmousedown = e => e.preventDefault();   // 누르는 동안 입력 칸이 닫히지 않게
  list.onclick = e => { const d = e.target.closest("[data-i]"); if (d) { pick(hits[+d.dataset.i]); inp.blur(); } };
  arrow.onmousedown = e => { e.preventDefault(); if (list.hidden) { inp.focus(); draw(true); } else inp.blur(); };
  show();
  return { get: () => cur, set: v => { cur = v || ""; show(); } };
}
function viewScreen(app) {
  const f = store.get("screen", { cap: { min: 1000 } });
  const field = ([k, l, u, , tip]) => `<label title="${esc(tip)}"><span>${l} <i>${u}</i></span>${["min", "max"].map(m => `<input type="number" step="any" inputmode="text" data-k="${k}" data-m="${m}" placeholder="${m === "min" ? "최소" : "최대"}" aria-label="${l} ${m === "min" ? "최소" : "최대"}">`).join("")}</label>`;
  const groups = [...new Set(SF.map(x => x[3]))].filter(g => g !== "main");
  app.innerHTML = `<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px">
    <div><div class="kicker">스크리너</div><h2>조건으로 전 종목 거르기</h2>
      <p class="small muted wide">${S.stocks.length.toLocaleString()}종목, ${S.meta.asof} 종가 기준</p></div>
    <div class="tabs spre" id="spre">${SPRESET.map(([l, o], i) => `<button data-k="${i}" title="${esc(screenConds(o).map(c => c.l).join(" · "))}">${l}</button>`).join("")}</div>
    <div class="sform" id="sform">
      <div class="sbar"><select id="smk" aria-label="시장">${[["ALL", "코스피+코스닥"], ["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]].map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
        <div id="ssec"></div>
        <input id="sq" type="search" placeholder="종목 이름" aria-label="종목 이름에 들어간 글자">
        <button type="button" class="act" id="smore" aria-controls="smorebox"></button></div>
      <div class="sgrid smain">${SF.filter(x => x[3] === "main").map(field).join("")}</div>
      <div id="smorebox">${groups.map(g => `<div class="sgrp">${g}</div><div class="sgrid">${SF.filter(x => x[3] === g).map(field).join("")}</div>`).join("")}
        <div class="sgrp">이동평균선</div><div class="chk">${SB.map(([k, l]) => `<label><input type="checkbox" data-b="${k}"> ${l}</label>`).join("")}</div></div>
    </div>
    <div class="schips" id="schips"></div>
    <div id="sres"><p class="loading">전 종목 계산 중…</p></div></div>`;
  const form = $("#sform"), nums = [...form.querySelectorAll("input[type=number]")], chks = [...form.querySelectorAll("input[type=checkbox]")];
  // 섹터: 고른 시장의 것만, 종목 수와 함께
  const cnt = {}; S.stocks.forEach(s => cnt[s.s] = (cnt[s.s] || 0) + 1);
  const secs = () => { const mk = $("#smk").value; return Object.keys(cnt).sort((a, b) => isKQsec(a) - isKQsec(b) || a.localeCompare(b)).filter(s => mk === "ALL" || isKQsec(s) === (mk === "KOSDAQ")).map(s => ({ v: s, l: s, sub: cnt[s] + "종목" })); };
  const sec = comboBox($("#ssec"), { all: "전체 섹터 (검색)", label: "섹터 검색해서 고르기", items: secs, value: f.sec || "", onPick: () => go(0) });
  const read = () => { const o = {}; nums.forEach(i => { if (i.value !== "") (o[i.dataset.k] ||= {})[i.dataset.m] = +i.value; });
    chks.forEach(i => { if (i.checked) o[i.dataset.b] = true; });
    o.mk = $("#smk").value; o.sec = sec.get(); o.q = $("#sq").value.trim(); return o; };
  const write = o => { nums.forEach(i => i.value = o[i.dataset.k]?.[i.dataset.m] ?? ""); chks.forEach(i => i.checked = !!o[i.dataset.b]);
    $("#smk").value = o.mk || "ALL"; sec.set(o.sec); $("#sq").value = o.q || ""; };
  const setMore = on => { store.set("scrmore", on); form.classList.toggle("open", on); paintMore(); };
  const paintMore = () => { const on = form.classList.contains("open"), n = screenConds(read()).filter(c => SF.some(x => x[0] === c.id && x[3] !== "main") || SB.some(x => x[0] === c.id)).length;
    $("#smore").textContent = (on ? "조건 접기 ▴" : "조건 더 보기 ▾") + (n ? ` · ${n}개 사용 중` : ""); $("#smore").setAttribute("aria-expanded", on); };
  // 조건이 바뀔 때마다: 켜진 프리셋·조건 칩·잘못 넣은 칸 표시
  const paint = o => {
    const strip = x => JSON.stringify([...SF, ...SB].map(([k]) => x[k] ?? null)), now = strip(o);
    $("#spre").querySelectorAll("button").forEach(b => { const on = strip(SPRESET[+b.dataset.k][1]) === now; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    const cs = screenConds(o), box = $("#schips");
    box.innerHTML = cs.length ? cs.map(c => `<span class="schip"><button type="button" data-go="${c.id}" title="이 조건 고치기">${esc(c.l)}</button><button type="button" data-x="${c.id}" aria-label="${esc(c.l)} 조건 빼기">✕</button></span>`).join("") + `<button type="button" class="schipall" data-x="*">모두 지우기</button>` : `<span class="small muted">걸린 조건이 없어요. 위에서 프리셋을 고르거나 숫자를 넣어 보세요.</span>`;
    nums.forEach(i => { const c = o[i.dataset.k]; i.classList.toggle("bad", !!c && c.min != null && c.max != null && c.min > c.max); i.classList.toggle("has", i.value !== ""); });
    paintMore();
  };
  let tm; const go = (ms = 200) => { clearTimeout(tm); tm = setTimeout(() => { const o = read(); store.set("screen", o); paint(o); renderScreen(o, apply); }, ms); };
  const apply = o => { write(o); go(0); };
  form.addEventListener("input", () => go()); form.addEventListener("change", e => {
    if (e.target.id === "smk" && sec.get() && !secs().some(x => x.v === sec.get())) sec.set("");   // 코스피 섹터를 고른 채 코스닥으로 바꾸면 늘 0개라서
    go(); });
  nums.forEach(i => i.addEventListener("wheel", () => i.blur(), { passive: true }));   // 스크롤하다 숫자가 바뀌지 않게
  $("#smore").onclick = () => setMore(!form.classList.contains("open"));
  // 프리셋은 숫자 조건만 바꿈 (고른 시장·섹터·이름은 그대로). 켜진 걸 다시 누르면 끔
  $("#spre").querySelectorAll("button").forEach(b => b.onclick = () => { const o = read(); apply({ ...(b.classList.contains("on") ? {} : SPRESET[+b.dataset.k][1]), mk: o.mk, sec: o.sec, q: o.q }); });
  $("#schips").onclick = e => { const x = e.target.closest("[data-x]"), g = e.target.closest("[data-go]");
    if (x) { apply(x.dataset.x === "*" ? {} : screenConds(read()).find(c => c.id === x.dataset.x).drop(read())); return; }
    if (g) { const k = g.dataset.go, i = k === "mk" ? $("#smk") : k === "sec" ? $("#ssec input") : k === "q" ? $("#sq") : form.querySelector(`[data-k="${k}"],[data-b="${k}"]`);
      if (i && !i.offsetParent) setMore(true); i?.focus(); i?.scrollIntoView({ block: "center" }); } };
  write(f); form.classList.toggle("open", !!store.get("scrmore", false)); paint(read());
  renderScreen(f, apply);
}
const fCell = v => `<td style="color:${v == null ? "var(--faint)" : v >= 80 ? "var(--up)" : v <= 20 ? "var(--down)" : "var(--sub)"}">${v ?? "–"}</td>`;
const SCOL = {
  p: ["현재가", r => `<td>${fmtNum(r.p)}</td>`], d1: ["오늘", r => pctCell(r.d1, 8)], w1: ["1주", r => pctCell(r.w1, 15)], m1: ["1개월", r => pctCell(r.m1, 30)], m3: ["3개월", r => pctCell(r.m3, 50)],
  ytd: ["YTD", r => pctCell(r.ytd, 60)], vs1m: ["섹터대비 1개월", r => `<td class="${cls(r.vs1m)}">${r.vs1m == null ? "–" : (r.vs1m > 0 ? "+" : "") + r.vs1m.toFixed(1) + "%p"}</td>`], mom12: ["12-1모멘텀", r => pctCell(r.mom12, 80)],
  dHi: ["52주고점 대비", r => `<td class="${r.dHi != null && r.dHi > -3 ? "up" : ""}">${fmtPct(r.dHi, 1)}</td>`], mdd20: ["20일MDD", r => `<td class="down">${fmtPct(r.mdd20, 1)}</td>`],
  sd: ["변동성", r => `<td>${r.sd == null ? "–" : r.sd.toFixed(0) + "%"}</td>`], vr: ["거래량배수", r => `<td class="${r.vr >= 3 ? "up" : ""}">${r.vr == null ? "–" : r.vr.toFixed(1) + "x"}</td>`],
  val: ["거래대금(억)", r => `<td>${fmtNum(r.val)}</td>`], over: ["매물대위", r => `<td>${r.over == null ? "–" : r.over.toFixed(0) + "%"}</td>`],
  per: ["PER", r => `<td>${r.per ? r.per.toFixed(1) : "–"}</td>`], pbr: ["PBR", r => `<td>${r.pbr ? r.pbr.toFixed(2) : "–"}</td>`], div: ["배당%", r => `<td>${r.div ? r.div.toFixed(1) : "–"}</td>`],
  roe: ["ROE", r => `<td>${r.roe == null ? "–" : r.roe.toFixed(1) + "%"}</td>`],
  fAll: ["멀티팩터", r => `<td class="${r.fAll >= 75 ? "up" : ""}">${r.fAll ?? "–"}</td>`], fV: ["밸류", r => fCell(r.fV)], fM: ["모멘텀", r => fCell(r.fM)], fQ: ["퀄리티", r => fCell(r.fQ)], fL: ["저변동", r => fCell(r.fL)],
  cap: ["시총(억)", r => `<td>${fmtNum(r.cap)}</td>`],
};
/** 표가 본문 폭보다 넓으면 화면 양옆 빈 곳까지 넓혀서 잘리지 않게 (그래도 모자라면 옆으로 밀기) */
function fitScreen() {
  const el = $("#stab"), w = el?.querySelector(".tablewrap"); if (!w) return;
  el.style.width = el.style.marginLeft = "";
  const base = el.clientWidth, need = w.querySelector("table").offsetWidth; if (need <= base) return;
  const left = el.getBoundingClientRect().left, room = document.documentElement.clientWidth - (parseFloat(getComputedStyle(document.body).paddingRight) || 0) - 16;   // 채팅 창이 열려 있으면 그만큼 뺌
  const width = Math.min(need + 1, room - 16); if (width <= base) return;
  const x = Math.max(16, Math.min(left - (width - base) / 2, room - width));
  el.style.width = width + "px"; el.style.marginLeft = x - left + "px";
}
const SCOL_BASE = ["m1", "ytd", "dHi", "mdd20", "vr", "val", "per", "pbr", "div", "fAll", "fV", "fM", "fQ", "fL", "cap"];
async function renderScreen(f, apply) {
  const tok = S.scrTok = {}, U = await universe();
  if (f.over && !U.overDone) { const e = $("#sres"); if (e) e.innerHTML = `<p class="loading">매물대 계산 중…</p>`; await overhead(U); U.overDone = true; }
  const el = $("#sres"); if (!el || tok !== S.scrTok) return;   // 그 사이 조건이 또 바뀌었으면 새 것만 그림
  const cs = screenConds(f), hit = U.rows.filter(r => cs.every(c => c.test(r)));
  if (!hit.length) {   // 0종목: 이유와, 어느 조건을 빼면 몇 종목이 되는지
    const bad = SF.find(([k]) => f[k]?.min != null && f[k]?.max != null && f[k].min > f[k].max);
    const opt = cs.map(c => ({ c, n: U.rows.filter(r => cs.every(x => x === c || x.test(r))).length })).filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, 5);
    el.innerHTML = `<div class="empty"><b>조건에 맞는 종목이 없어요.</b><div class="small" style="margin-top:4px">${bad ? `${bad[1]}의 최소가 최대보다 커요. 두 숫자를 확인해 주세요.` : opt.length ? "아래 조건 하나를 빼면 이만큼 나와요." : "조건을 두 개 이상 풀어야 나와요."}</div>
      <div class="tabs" style="justify-content:center;margin-top:10px">${opt.map((x, i) => `<button type="button" data-i="${i}">${esc(x.c.l)} 빼기 → ${x.n.toLocaleString()}종목</button>`).join("")}</div></div>`;
    el.querySelectorAll("[data-i]").forEach(b => b.onclick = () => apply(opt[+b.dataset.i].c.drop(f)));
    return;
  }
  // 조건으로 건 항목은 표 앞쪽으로. 정렬은 고른 대로 유지
  const act = SF.map(x => x[0]).filter(k => f[k] && k !== "d1" && k !== "cap"), keys = ["p", "d1", ...act, ...SCOL_BASE.filter(k => !act.includes(k))];
  const qk = f.fAll || f.fV || f.fM || f.fQ || f.fL, st = S.scrSort && (S.scrSort.key === "n" || keys.includes(S.scrSort.key)) ? S.scrSort : { key: qk ? "fAll" : "val", asc: false };
  el.innerHTML = `<p class="small" style="margin:0 0 6px"><b>${hit.length.toLocaleString()}</b>종목${hit.length > 400 ? " · 정렬 순서대로 400개만 표시" : ""}<span class="wide"> · 제목을 누르면 정렬, 행을 누르면 종목 차트</span></p><div id="stab"></div>`;
  sortableTable($("#stab"), [
    { k: "n", l: "종목", f: r => `<td class="name">${star(r.t)}${esc(r.n)}<small>${r.t} · ${esc(r.s.replace("코스닥 ", "코스닥·"))}</small></td>` },
    ...keys.map(k => ({ k, l: SCOL[k][0], f: SCOL[k][1], t: SF.find(x => x[0] === k)?.[4], on: act.includes(k) })),
  ], hit, { key: st.key, asc: st.asc, limit: 400, onSort: (key, asc) => S.scrSort = { key, asc }, onRow: r => { S.scrY = scrollY; openStock(r.t); } });
  fitScreen(); if (!S.scrFit) { S.scrFit = true; addEventListener("resize", fitScreen); }
  if (S.scrY) { const y = S.scrY; S.scrY = 0; requestAnimationFrame(() => scrollTo(0, y)); }   // 종목 차트에서 돌아오면 보던 자리로
}

/* ---------------- 리포트 ---------------- */
/* ---------------- 목표가 레이더 (리포트 목표가 변화로 보는 신호) ----------------
   - 컨센 목표가: 증권사별 '가장 최근' 목표가의 평균 (180일 넘은 건 뺌)
   - 리비전: 같은 증권사의 직전 목표가 대비 상향/하향 건수 → 점수 = (상향-하향)/(상향+하향)
   - 연구 결과 요약: 목표가·이익추정 '상향 흐름'은 이후 주가에 이어지는 경향(리비전 모멘텀),
     괴리율(목표가/현재가)만으로는 신호가 약함(목표가는 늘 높게 나오는 편향) */
const TP_STALE = 180;
function consensusAt(list, day) {
  const last = new Map(), cut = isoMinus(day, TP_STALE);
  for (const r of list) { if (!r.tp || r.date > day) continue; const k = r.broker || r.nid, o = last.get(k); if (!o || r.date >= o.date) last.set(k, r); }
  const v = [...last.values()].filter(r => r.date >= cut).map(r => r.tp);
  return v.length ? { v: v.reduce((a, b) => a + b, 0) / v.length, n: v.length, hi: Math.max(...v), lo: Math.min(...v) } : null;
}
function tpStats(list, asof, price) {
  const now = consensusAt(list, asof), m1 = consensusAt(list, isoMinus(asof, 30)), m3 = consensusAt(list, isoMinus(asof, 91));
  const recent = list.filter(r => r.date >= isoMinus(asof, 91) && r.tp && r.prev_tp);
  const up = recent.filter(r => r.tp > r.prev_tp).length, dn = recent.filter(r => r.tp < r.prev_tp).length;
  const score = up + dn ? (up - dn) / (up + dn) : null;
  const c1 = now && m1 ? (now.v / m1.v - 1) * 100 : null, c3 = now && m3 ? (now.v / m3.v - 1) * 100 : null;
  const gap = now && price ? (now.v / price - 1) * 100 : null;
  const sig = c1 == null && score == null ? ["", "자료 부족"] : (c1 ?? 0) > 0 && (score ?? 0) >= 0.3 ? ["up", "상향 흐름"] : (c1 ?? 0) < 0 && (score ?? 0) <= -0.3 ? ["down", "하향 흐름"] : ["", "보합"];
  return { now, c1, c3, up, dn, score, gap, sig, n90: list.filter(r => r.date >= isoMinus(asof, 91)).length };
}
async function tpRadar(box, reps, ws, pickT) {
  const U = await universe(), asof = S.meta.asof;
  const rows = ws.map(t => ({ t, n: S.byT[t]?.n || FB.watch[t]?.name || t, ...tpStats(reps.filter(r => r.t === t), asof, U.byT[t]?.p) }))
    .sort((a, b) => (b.score ?? -9) - (a.score ?? -9) || (b.c1 ?? -99) - (a.c1 ?? -99));
  box.innerHTML = `<section class="block"><div class="kicker">목표가 레이더</div>
    <h3 style="margin:2px 0 4px">증권사 목표가가 올라가는 중인가 내려가는 중인가</h3>
    <p class="small muted" style="margin:0 0 8px">컨센 목표가 = 증권사별 최근 목표가 평균(${TP_STALE}일 이내). 상향·하향 = 최근 3개월 리포트가 같은 증권사 직전 목표가보다 올렸는지·내렸는지.
      목표가가 계속 <b>올라가는 흐름</b>은 그 뒤 주가에도 이어지는 경향이 알려져 있고, 괴리율(목표가가 현재가보다 얼마나 높은지)만으로는 신호가 약해요(목표가는 원래 높게 나오는 편).</p>
    <div class="tablewrap"><table><thead><tr><th>종목</th><th>신호</th><th>컨센 목표가</th><th>1개월 변화</th><th>3개월 변화</th><th>상향/하향(3개월)</th><th>수정 점수</th><th>괴리율</th><th>리포트(3개월)</th></tr></thead><tbody>
    ${rows.map(r => `<tr data-t="${r.t}" style="cursor:pointer"><td class="name">${esc(r.n)}</td>
      <td><span class="chip ${r.sig[0]}">${r.sig[1]}</span></td>
      <td>${r.now ? fmtNum(Math.round(r.now.v)) + ` <small class="muted">${r.now.n}곳</small>` : "–"}</td>
      <td class="${cls(r.c1)}">${fmtPct(r.c1, 1)}</td><td class="${cls(r.c3)}">${fmtPct(r.c3, 1)}</td>
      <td><span class="up">${r.up}</span> / <span class="down">${r.dn}</span></td>
      <td class="${cls(r.score)}">${r.score == null ? "–" : (r.score > 0 ? "+" : "") + r.score.toFixed(2)}</td>
      <td class="${cls(r.gap)}">${fmtPct(r.gap, 1)}</td><td>${r.n90}</td></tr>`).join("") || `<tr><td colspan="9" class="muted">관심종목 리포트가 아직 없어요</td></tr>`}
    </tbody></table></div>
    <div id="tpc" style="margin-top:12px"></div></section>`;
  const draw = t => {
    box.querySelectorAll("tr[data-t]").forEach(tr => tr.classList.toggle("sel", tr.dataset.t === t));
    const list = reps.filter(r => r.t === t), c = U.C[t], el = box.querySelector("#tpc"); if (!el) return;
    if (!c || !list.some(r => r.tp)) { el.innerHTML = `<p class="small muted">${esc(S.byT[t]?.n || t)}: 목표가가 있는 리포트가 없어요</p>`; return; }
    const i0 = Math.max(0, U.D.findIndex(d => d >= isoMinus(asof, 365))), D = U.D.slice(i0);
    const cons = D.map(d => consensusAt(list, d)?.v ?? null);
    el.innerHTML = `<div class="small" style="margin-bottom:4px"><b>${esc(S.byT[t]?.n || t)}</b> 주가와 컨센 목표가 (최근 1년) <span class="muted">· 표에서 종목을 누르면 바뀜</span></div><div id="tpcc"></div>`;
    S.charts.push(lineChart(el.querySelector("#tpcc"), D, [
      { label: "주가", data: c.slice(i0), color: css("--ink") },
      { label: "컨센 목표가", data: cons, color: css("--up"), dash: [5, 3] }], { height: 240, won: true,
    }));
  };
  box.querySelectorAll("tr[data-t]").forEach(tr => tr.onclick = () => { pickT?.(tr.dataset.t); draw(tr.dataset.t); });
  if (rows.length) draw(rows[0].t);
  return draw;
}

/* ---------------- [지금 리포트 받기] → GitHub Actions(reports.yml) → Firebase ---------------- */
const GH_REPO = (() => { const h = location.hostname.match(/^([\w-]+)\.github\.io$/); return h ? h[1] + "/" + location.pathname.split("/")[1] : null; })();  // 사이트 주소에서 저장소 이름을 앎
async function reloadReports() {
  const r = await FB.F.getDoc(FB.F.doc(FB.db, "state", "reports"));
  if (r.exists()) { const x = r.data(); S.reports = prepReports(JSON.parse(x.json || "[]")); S.reportsInfo = x.updated; }
}
async function fetchReportsNow(btn, msg, done) {
  const F = FB.F, say = (t, c = "") => { msg.innerHTML = t; msg.className = "small " + c; };
  if (!GH_REPO) { say("이 기능은 실제 사이트 주소에서만 돼요.", "down"); return; }
  let tok = null;
  try { const g = await F.getDoc(F.doc(FB.db, "state", "gh")); tok = g.exists() ? g.data().token : null; } catch {}
  if (!tok) { ghSetup(msg, () => fetchReportsNow(btn, msg, done)); return; }
  btn.disabled = true; say("요청 보내는 중…");
  const t0 = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  try {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/actions/workflows/reports.yml/dispatches`, { method: "POST",
      headers: { Authorization: "Bearer " + tok, Accept: "application/vnd.github+json" }, body: JSON.stringify({ ref: "main" }) });
    if (r.status === 401 || r.status === 403 || r.status === 404) { btn.disabled = false; say(`GitHub 토큰이 안 맞아요 (${r.status}). 다시 넣어 주세요.`, "down"); ghSetup(msg, () => fetchReportsNow(btn, msg, done), true); return; }
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 120));
  } catch (e) { btn.disabled = false; say("요청 실패: " + esc(e.message), "down"); return; }
  say("네이버에서 받는 중… 보통 1~2분 (창 닫아도 계속 진행돼요)");
  const start = Date.now();
  const poll = async () => {
    if (!document.body.contains(btn)) return;
    try { const j = await F.getDoc(F.doc(FB.db, "state", "report_job")), x = j.exists() ? j.data() : {};
      if (x.at >= t0 && x.state === "done") { await reloadReports(); btn.disabled = false; say(`완료 · 새 리포트 ${x.new ?? 0}건`, "up"); done(); return; }
      if (x.at >= t0 && x.state === "error") { btn.disabled = false; say("받기 실패: " + esc(x.msg || ""), "down"); return; }
    } catch {}
    if (Date.now() - start > 8 * 60e3) { btn.disabled = false; say(`오래 걸리네요. <a href="https://github.com/${GH_REPO}/actions/workflows/reports.yml" target="_blank" rel="noopener">GitHub 진행 상황 보기 ↗</a>`); return; }
    setTimeout(poll, 8000);
  };
  setTimeout(poll, 15000);
}
function ghSetup(msg, then, again = false) {
  msg.className = "small";
  msg.innerHTML = `<div class="ghsetup"><b>${again ? "토큰 다시 넣기" : "처음 한 번만: GitHub 토큰 넣기"}</b>
    <ol><li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub 토큰 만들기 ↗</a> → Repository access: <b>Only select → ${GH_REPO}</b></li>
    <li>Permissions → Repository → <b>Actions: Read and write</b> → Generate → 복사</li>
    <li>아래에 붙여넣고 저장 (내 Firebase 에만 저장돼서 로그인한 나만 읽을 수 있어요)</li></ol>
    <input id="ghtok" type="password" placeholder="github_pat_..." style="width:260px"> <button class="act" id="ghsave">저장하고 받기</button></div>`;
  msg.querySelector("#ghsave").onclick = async () => { const v = msg.querySelector("#ghtok").value.trim(); if (!v) return;
    try { await FB.F.setDoc(FB.F.doc(FB.db, "state", "gh"), { token: v }); then(); } catch (e) { alert("저장 실패: " + e.message); } };
}

function viewReports(app) {
  app.innerHTML = `<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:14px;max-width:820px">
    <div><div class="kicker">리포트</div><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h2 id="rh" style="margin:0">관심종목 리포트</h2>
      <button class="act" id="rget" hidden>⟳ 지금 리포트 받기</button></div><div id="rmsg" class="small muted"></div>
      <p class="small muted" style="margin:4px 0 0">관심종목(☆)의 네이버 증권 리서치를 보여줘요. 로그인한 본인만 볼 수 있어요. <span id="rsrc"></span></p></div>
    <div id="rlinks" class="nvlinks"></div>
    <div id="tpr"></div>
    <div id="rfw"></div><ul class="feed" id="rl"><li class="muted small">불러오는 중…</li></ul></div>`;
  const render = async () => {
    const ws = Object.keys(FB.watch).filter(inWatch), reps = FB.user ? await reportsFor(ws) : [], names = [...new Set(ws.map(t => S.byT[t]?.n || FB.watch[t].name || t))].sort();
    if (!$("#rl")) return;
    $("#rsrc").textContent = !FB.user ? "" : "아래 목록: " + (S.reportsInfo ? `마지막으로 받은 시각 ${S.reportsInfo} (평일 하루 5번 자동 · 위 버튼으로 바로 받기)` : "아직 받은 목록 없음 · 위 [지금 리포트 받기]");
    $("#rlinks").innerHTML = FB.user && ws.length ? `<span class="small muted">네이버 리서치 바로가기</span> ` + ws.map(t =>
      `<a class="act" href="https://m.stock.naver.com/domestic/stock/${t}/research" target="_blank" rel="noopener">${esc(S.byT[t]?.n || FB.watch[t].name || t)} ↗</a>`).join("") : "";
    const gb = $("#rget"); gb.hidden = !FB.user;
    gb.onclick = () => fetchReportsNow(gb, $("#rmsg"), render);
    if (!FB.user) { $("#rfw").innerHTML = ""; $("#tpr").innerHTML = ""; $("#rh").textContent = "관심종목 리포트"; return reportGate($("#rl"), []); }
    $("#rh").textContent = `관심종목 리포트 ${reps.length}건`;
    $("#rfw").innerHTML = `<select id="rf" aria-label="종목"><option value="">전체 종목</option>${names.map(n => `<option>${esc(n)}</option>`).join("")}</select>
      <a class="small" id="rnv" target="_blank" rel="noopener" style="margin-left:8px" hidden>네이버에서 이 종목 리포트 전체 ↗</a>`;
    const draw = () => { const f = $("#rf").value, t = ws.find(x => (S.byT[x]?.n || FB.watch[x].name) === f);
      $("#rnv").hidden = !t; if (t) $("#rnv").href = `https://m.stock.naver.com/domestic/stock/${t}/research`;
      reportGate($("#rl"), reps.filter(r => !f || r.n === f), ws.length ? "관심종목 리포트가 아직 없어요." : "관심종목이 없어요. 종목 차트에서 ☆ 를 눌러 추가하세요."); };
    $("#rf").onchange = draw; draw();
    destroyCharts();
    await tpRadar($("#tpr"), reps, ws, t => { const n = S.byT[t]?.n || FB.watch[t]?.name; if ($("#rf") && n) { $("#rf").value = n; draw(); } });
  };
  FB.listeners = [render]; FB.ready.then(render);
}
