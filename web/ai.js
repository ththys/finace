/* ---------------- Claude 에게 묻기: 사이트가 가진 데이터(가격·지표·수급·매크로·일정·리포트)를 도구로 읽고 답함 ----------------
   브라우저에서 바로 Anthropic API 호출. API 키는 로그인하면 Firebase state/claude 에(허용된 계정만 읽음), 아니면 이 브라우저에만 */
const AI = { open: false, msgs: [], busy: false, key: null };
const AI_MODELS = [["claude-sonnet-5-5", "Sonnet (기본)"], ["claude-opus-5-5", "Opus (깊게, 비쌈)"], ["claude-haiku-5-5", "Haiku (빠르고 쌈)"]];
const rnd = v => typeof v === "number" ? Math.round(v * 100) / 100 : v;
const compact = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, rnd(v)]));

async function aiKeyLoad() {
  if (AI.key) return AI.key;
  if (FB.user) { try { const r = await FB.F.getDoc(FB.F.doc(FB.db, "state", "claude")); if (r.exists()) AI.key = r.data().key; } catch {} }
  if (!AI.key) try { AI.key = localStorage.getItem("kd_claude_key"); } catch {}
  return AI.key;
}
async function aiKeySave(k) {
  AI.key = k || null;
  if (FB.user) { try { await FB.F.setDoc(FB.F.doc(FB.db, "state", "claude"), { key: k || "" }); return "내 계정(Firebase)에 저장했어요. 다른 기기에서도 로그인하면 써요."; } catch (e) { console.warn(e); } }
  try { k ? localStorage.setItem("kd_claude_key", k) : localStorage.removeItem("kd_claude_key"); } catch {}
  return "이 브라우저에만 저장했어요.";
}

/* ---------- 도구 ---------- */
const findT = q => { q = String(q || "").trim(); if (S.byT[q]) return q;
  const s = S.stocks.find(x => x.n === q) || S.stocks.find(x => x.n.replace(/\s/g, "").toLowerCase() === q.replace(/\s/g, "").toLowerCase()) || S.stocks.find(x => x.n.includes(q));
  return s?.t || null; };
const AI_TOOLS = [
  { name: "current_view", description: "사용자가 지금 사이트에서 보고 있는 화면(메뉴, 종목 차트의 종목, 기간)을 알려줌. '이거', '지금 보는 종목' 같은 말이 나오면 먼저 호출.", input_schema: { type: "object", properties: {} },
    run: async () => { const t = store.get("stock", null); return { menu: location.hash.slice(1) || "home", stock: t && S.byT[t] ? { t, name: S.byT[t].n } : null, data_asof: S.meta.asof, today_kst: kstToday() }; } },
  { name: "find_stock", description: "종목 이름·코드 일부로 종목 찾기. 최대 10개.", input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: async ({ query }) => S.stocks.filter(s => s.t.includes(query) || s.n.includes(query)).slice(0, 10).map(s => ({ t: s.t, name: s.n, sector: s.s, market: s.m, cap_억: s.cap })) },
  { name: "stock_summary", description: "한 종목의 현재가·수익률(1일/1주/1개월/3개월/1년/YTD)·52주 고저·이동평균 위치·변동성·PER/PBR/배당·퀀트 점수·최근 일봉(OHLCV)·RSI·받아 둔 증권사 리포트(목표가). 가격은 원, 수익률은 %.",
    input_schema: { type: "object", properties: { stock: { type: "string", description: "종목 이름 또는 6자리 코드" }, bars: { type: "integer", description: "최근 일봉 개수 (기본 40, 최대 250)" } }, required: ["stock"] },
    run: async ({ stock, bars = 40 }) => { const t = findT(stock); if (!t) return { error: "종목을 못 찾았어요: " + stock };
      const U = await universe(), r = U.byT[t]; bars = Math.min(250, Math.max(5, bars | 0));
      const B = await loadBars(t, isoMinus(S.meta.asof, Math.ceil(bars * 1.6) + 40)), n = B.d.length, rsi = rsiArr(B.c);
      const rows = []; for (let i = Math.max(0, n - bars); i < n; i++) rows.push([B.d[i], B.o[i], B.h[i], B.l[i], B.c[i], B.v[i]]);
      const reps = (S.reports || []).filter(x => x.t === t).slice(0, 10).map(x => compact({ date: x.date, broker: x.broker, title: x.title, opinion: x.op, target: x.tp, prev_target: x.prev_tp }));
      let live = null; try { const L = await livePrices([t]); if (L[t]) live = { price: L[t].p, today_pct: rnd(L[t].d1), at: L._at }; } catch {}
      return { t, name: r?.n || S.byT[t].n, sector: S.byT[t].s, market: S.byT[t].m, close_asof: S.meta.asof, live,
        stats: r ? compact({ price: r.p, cap_억: r.cap, d1: r.d1, w1: r.w1, m1: r.m1, m3: r.m3, y1: r.y1, ytd: r.ytd, hi52: r.hi52, lo52: r.lo52, from_hi52_pct: r.dHi, above_ma20: r.a20, above_ma60: r.a60, above_ma200: r.a200,
          ma_aligned_20_60_120: r.align, vol_annual_pct: r.sd, mdd60: r.mdd60, drawdown_60d_pct: r.cur60, volume_vs_20d: r.vr, value_traded_억: r.val, per: r.per, pbr: r.pbr, div_pct: r.div, roe_pct: r.roe, vs_sector_1m: r.vs1m,
          q_value: r.fV, q_momentum: r.fM, q_quality: r.fQ, q_lowvol: r.fL, q_multi: r.fAll }) : null,
        rsi14: rnd(rsi.at(-1)), bars_cols: ["date", "open", "high", "low", "close", "volume"], bars: rows, reports: reps, in_watchlist: !!FB.watch[t] }; } },
  { name: "screen_stocks", description: "전 종목(코스피·코스닥)에서 조건으로 거르고 정렬. 필드: price,cap_억,d1,w1,m1,m3,y1,ytd,from_hi52_pct,per,pbr,div_pct,roe_pct,vol_annual_pct,volume_vs_20d,value_traded_억,q_value,q_momentum,q_quality,q_lowvol,q_multi,vs_sector_1m. 수익률은 %.",
    input_schema: { type: "object", properties: { market: { type: "string", enum: ["ALL", "KOSPI", "KOSDAQ"] }, sector: { type: "string" },
      conditions: { type: "array", items: { type: "object", properties: { field: { type: "string" }, op: { type: "string", enum: [">", ">=", "<", "<=", "=="] }, value: { type: "number" } }, required: ["field", "op", "value"] } },
      sort_by: { type: "string" }, ascending: { type: "boolean" }, limit: { type: "integer" } } },
    run: async ({ market = "ALL", sector, conditions = [], sort_by = "cap_억", ascending = false, limit = 20 }) => {
      const U = await universe(), F = { price: "p", "cap_억": "cap", from_hi52_pct: "dHi", div_pct: "div", roe_pct: "roe", vol_annual_pct: "sd", volume_vs_20d: "vr", "value_traded_억": "val",
        q_value: "fV", q_momentum: "fM", q_quality: "fQ", q_lowvol: "fL", q_multi: "fAll" }, g = (r, f) => r[F[f] || f];
      const ok = (a, op, b) => a != null && (op === ">" ? a > b : op === ">=" ? a >= b : op === "<" ? a < b : op === "<=" ? a <= b : a === b);
      const rows = U.rows.filter(r => (market === "ALL" || r.m === market) && (!sector || r.s.includes(sector)) && conditions.every(c => ok(g(r, c.field), c.op, c.value)))
        .sort((a, b) => ((g(a, sort_by) ?? -1e18) - (g(b, sort_by) ?? -1e18)) * (ascending ? 1 : -1));
      return { matched: rows.length, rows: rows.slice(0, Math.min(50, limit)).map(r => compact({ t: r.t, name: r.n, sector: r.s, price: r.p, cap_억: r.cap, d1: r.d1, m1: r.m1, ytd: r.ytd, per: r.per, pbr: r.pbr, q_multi: r.fAll, [sort_by]: g(r, sort_by) })) }; } },
  { name: "market_overview", description: "시장 요약: 오늘 시장 브리핑, 코스피·코스닥·VKOSPI·VIX·달러인덱스·원달러·미국 금리 최근값과 변화, 투자자별 코스피 순매수 최근 5일(억원), 레버리지 ETF·옵션 감마 요약은 없음.",
    input_schema: { type: "object", properties: {} },
    run: async () => { const [M, Fl] = await Promise.all([loadX("macro").catch(() => null), loadX("flow").catch(() => null)]);
      const lastOf = k => { const z = M?.[k]; if (!z) return null; const n = z.v.length, at = j => z.v[Math.max(0, n - 1 - j)];
        return compact({ date: z.d.at(-1), value: at(0), chg_1d_pct: (at(0) / at(1) - 1) * 100, chg_1m_pct: (at(0) / at(21) - 1) * 100 }); };
      const flows = {}; if (Fl?.m?.KOSPI) for (const [who, arr] of Object.entries(Fl.m.KOSPI)) if (Array.isArray(arr)) flows[who] = rnd(arr.slice(-5).reduce((a, b) => a + (b || 0), 0));
      return { asof: S.meta.asof, brief: S.home?.brief, indices: Object.fromEntries(["IDX_KOSPI", "IDX_KOSDAQ", "VKOSPI", "VIXCLS", "DXY", "DEXKOUS", "DGS2", "DGS10"].map(k => [k, lastOf(k)])), kospi_net_buy_5d_억: flows }; } },
  { name: "sector_summary", description: "섹터별 시총가중 수익률(1일/1개월/YTD)과 종목 수. 강한·약한 섹터 파악용.", input_schema: { type: "object", properties: { market: { type: "string", enum: ["ALL", "KOSPI", "KOSDAQ"] } } },
    run: async ({ market = "ALL" }) => { const U = await universe(), g = {};
      U.rows.forEach(r => { if (market !== "ALL" && r.m !== market) return; const o = g[r.s] ||= { n: 0, w: 0, d1: 0, m1: 0, ytd: 0 }; o.n++; const w = r.cap || 0; o.w += w; o.d1 += w * (r.d1 || 0); o.m1 += w * (r.m1 || 0); o.ytd += w * (r.ytd || 0); });
      return Object.entries(g).map(([s, o]) => ({ sector: s, stocks: o.n, d1: rnd(o.d1 / o.w), m1: rnd(o.m1 / o.w), ytd: rnd(o.ytd / o.w) })).sort((a, b) => b.m1 - a.m1); } },
  { name: "upcoming_events", description: "다가오는 경제 일정(FOMC·CPI·고용·한은·옵션 만기·주요 경제지표의 예상·이전·실제치). 한국 시간.", input_schema: { type: "object", properties: { days: { type: "integer" } } },
    run: async ({ days = 21 }) => { const { evs, today } = await loadEvents(), end = isoMinus(today, -Math.min(90, days));
      return evs.filter(e => e[0] >= isoMinus(today, 3) && e[0] <= end && (e[1] !== "tv" || e[4].importance >= 1)).slice(0, 60)
        .map(e => compact({ date: e[0], kind: e[1], name: e[2], note: e[3], actual: e[4]?.actual, forecast: e[4]?.forecast, previous: e[4]?.previous })); } },
  { name: "watchlist", description: "사용자의 관심종목 목록과 각 종목 현재가·수익률(로그인했을 때만).", input_schema: { type: "object", properties: {} },
    run: async () => { if (!FB.user) return { error: "로그인 안 됨" }; const U = await universe();
      return Object.entries(FB.watch).map(([t, w]) => { const r = U.byT[t]; return compact({ t, name: w.name || r?.n, group: w.group, price: r?.p, d1: r?.d1, m1: r?.m1, ytd: r?.ytd }); }); } },
];

/* ---------- 대화 ---------- */
const AI_SYSTEM = () => `너는 개인용 한국 주식 분석 사이트 '코스피 데일리' 안의 도우미다. 사용자는 한국 개인 투자자이고 판단은 본인이 한다.
- 숫자는 추측하지 말고 도구로 사이트 데이터를 읽어서 답한다. 데이터 기준일(종가)은 ${S.meta.asof}, 오늘(한국)은 ${kstToday()}.
- '이거', '지금 보는' 같은 말은 current_view 로 확인한다.
- 한국어로, 짧고 쉬운 말로. 핵심 숫자와 날짜를 같이. 표가 낫다면 짧은 마크다운 표.
- 매수·매도 지시는 하지 않고 근거와 시나리오, 확인할 점을 준다. 상승=빨강, 하락=파랑 관례.`;
async function aiCall(model) {
  const body = { model, max_tokens: 2000, system: AI_SYSTEM(), messages: AI.msgs, tools: AI_TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema })) };
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
    headers: { "content-type": "application/json", "x-api-key": AI.key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }, body: JSON.stringify(body) });
  const js = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(js?.error?.message || ("HTTP " + r.status));
  return js;
}
async function aiAsk(text) {
  if (AI.busy || !text.trim()) return;
  if (!(await aiKeyLoad())) { aiRender("API 키를 먼저 넣어 주세요 (⚙ 설정)."); return; }
  AI.busy = true; AI.msgs.push({ role: "user", content: text }); aiRender();
  const model = store.get("aimodel", AI_MODELS[0][0]);
  try {
    for (let step = 0; step < 10; step++) {
      const res = await aiCall(model);
      AI.msgs.push({ role: "assistant", content: res.content }); aiRender();
      const uses = res.content.filter(b => b.type === "tool_use"); if (res.stop_reason !== "tool_use" || !uses.length) break;
      const out = [];
      for (const u of uses) { const tool = AI_TOOLS.find(x => x.name === u.name); let val;
        try { val = tool ? await tool.run(u.input || {}) : { error: "없는 도구" }; } catch (e) { val = { error: String(e.message || e) }; }
        out.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(val).slice(0, 60000) }); }
      AI.msgs.push({ role: "user", content: out }); aiRender();
    }
  } catch (e) { AI.msgs.push({ role: "assistant", content: [{ type: "text", text: "⚠ 오류: " + e.message + (/key|auth|401/i.test(e.message) ? " (API 키를 확인해 주세요)" : "") }] }); }
  AI.busy = false; aiRender();
}
/* 간단 마크다운: 굵게·목록·표·줄바꿈 */
function aiMd(t) {
  const lines = esc(t).split("\n"), out = []; let tbl = null;
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
  for (const ln of lines) {
    if (/^\s*\|.*\|\s*$/.test(ln)) { if (/^\s*\|[\s:|-]+\|\s*$/.test(ln)) continue; (tbl ||= []).push(ln.trim().slice(1, -1).split("|").map(c => inline(c.trim()))); continue; }
    if (tbl) { out.push(`<div class="tablewrap"><table>${tbl.map((r, i) => `<tr>${r.map(c => i ? `<td>${c}</td>` : `<th>${c}</th>`).join("")}</tr>`).join("")}</table></div>`); tbl = null; }
    if (/^#{1,4}\s/.test(ln)) out.push(`<b>${inline(ln.replace(/^#+\s/, ""))}</b>`);
    else if (/^\s*[-*•]\s/.test(ln)) out.push(`<div style="padding-left:1em;text-indent:-.8em">• ${inline(ln.replace(/^\s*[-*•]\s/, ""))}</div>`);
    else out.push(ln.trim() ? `<div>${inline(ln)}</div>` : `<div style="height:6px"></div>`);
  }
  if (tbl) out.push(`<div class="tablewrap"><table>${tbl.map((r, i) => `<tr>${r.map(c => i ? `<td>${c}</td>` : `<th>${c}</th>`).join("")}</tr>`).join("")}</table></div>`);
  return out.join("");
}
const AI_TOOLNAME = { current_view: "지금 화면 확인", find_stock: "종목 찾기", stock_summary: "종목 데이터 읽기", screen_stocks: "종목 거르기", market_overview: "시장 요약 읽기", sector_summary: "섹터 읽기", upcoming_events: "일정 읽기", watchlist: "관심종목 읽기" };
function aiRender(note) {
  const box = $("#aimsgs"); if (!box) return;
  box.innerHTML = AI.msgs.map(m => {
    if (typeof m.content === "string") return `<div class="aim me">${esc(m.content)}</div>`;
    if (m.role === "user") return "";   // 도구 결과
    return m.content.map(b => b.type === "text" && b.text.trim() ? `<div class="aim">${aiMd(b.text)}</div>`
      : b.type === "tool_use" ? `<div class="aitool">· ${AI_TOOLNAME[b.name] || b.name}${b.input?.stock || b.input?.query ? " – " + esc(b.input.stock || b.input.query) : ""}</div>` : "").join("");
  }).join("") + (AI.busy ? `<div class="aitool">생각하는 중…</div>` : "") + (note ? `<div class="aitool">${esc(note)}</div>` : "")
    + (!AI.msgs.length ? `<div class="aitool">사이트 데이터를 읽고 답해요. 예) "지금 보는 종목 최근 흐름 정리해 줘", "코스피에서 PBR 1 미만이고 3개월 수익률 좋은 종목", "이번 주 중요한 일정과 시장 영향"</div>` : "");
  box.scrollTop = box.scrollHeight;
  const b = $("#aisend"); if (b) b.disabled = AI.busy;
}
function aiSettings() {
  const p = $("#aiset"); p.hidden = !p.hidden; if (p.hidden) return;
  aiKeyLoad().then(k => { $("#aikey").value = k ? k.slice(0, 12) + "…" + k.slice(-4) : ""; });
}
function aiInit() {
  if ($("#aifab")) return;
  document.body.insertAdjacentHTML("beforeend", `<button id="aifab" title="Claude 에게 묻기">Claude에게 묻기</button>
    <div id="aipanel" hidden><div class="aihead"><b>Claude</b><select id="aimodel">${AI_MODELS.map(([k, l]) => `<option value="${k}" ${k === store.get("aimodel", AI_MODELS[0][0]) ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button id="aiclear" title="새 대화">새 대화</button><button id="aisetb" title="설정">⚙</button><button id="aiclose" title="닫기">✕</button></div>
      <div id="aiset" hidden><div class="small">Anthropic API 키 (console.anthropic.com → API Keys). 쓰는 만큼 요금이 나가요. 로그인돼 있으면 내 계정에만 저장돼요.</div>
        <div style="display:flex;gap:6px;margin-top:6px"><input id="aikey" type="password" placeholder="sk-ant-..." style="flex:1;min-width:0"><button id="aikeysave">저장</button><button id="aikeydel">지우기</button></div><div id="aikeymsg" class="small muted"></div></div>
      <div id="aimsgs"></div>
      <form id="aiform"><textarea id="aiq" rows="2" placeholder="무엇이든 물어보세요 (Enter 보내기, Shift+Enter 줄바꿈)"></textarea><button id="aisend">보내기</button></form></div>`);
  $("#aifab").onclick = () => { $("#aipanel").hidden = false; $("#aifab").hidden = true; aiRender(); $("#aiq").focus(); };
  $("#aiclose").onclick = () => { $("#aipanel").hidden = true; $("#aifab").hidden = false; };
  $("#aiclear").onclick = () => { if (!AI.busy) { AI.msgs = []; aiRender(); } };
  $("#aisetb").onclick = aiSettings;
  $("#aimodel").onchange = e => store.set("aimodel", e.target.value);
  $("#aikeysave").onclick = async () => { const v = $("#aikey").value.trim(); if (!v.startsWith("sk-")) { $("#aikeymsg").textContent = "sk- 로 시작하는 키를 붙여 넣어 주세요."; return; } $("#aikeymsg").textContent = await aiKeySave(v); };
  $("#aikeydel").onclick = async () => { await aiKeySave(""); $("#aikey").value = ""; $("#aikeymsg").textContent = "지웠어요."; };
  $("#aiform").onsubmit = e => { e.preventDefault(); const q = $("#aiq").value; $("#aiq").value = ""; aiAsk(q); };
  $("#aiq").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#aiform").requestSubmit(); } };
  FB.listeners.push(() => { AI.key = null; });
}
