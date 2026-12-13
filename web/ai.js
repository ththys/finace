/* ---------------- Claude에게 묻기 → 집 PC 의 Claude Code (내 Pro 구독) ----------------
   집 PC 의 dashboard/ask_server.py(127.0.0.1:8765)가 `claude -p` 를 kospi 폴더에서 실행 → CLAUDE.md·kospi.db·notes/ 를 읽고 답함.
   그 PC 의 브라우저에서만 연결됨. 진행 상황은 줄 단위 JSON(stream-json) 으로 받음 */
const AI = { msgs: [], queue: [], now: null, att: [], stick: false, busy: false, session: null, ok: null, ctl: null, cid: null, view: "chat", list: null };
const newCid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const AI_URL = "http://127.0.0.1:8765";
const aiOn = () => document.body.classList.contains("signed");   // 로그인했을 때만 씀 (core.js renderUser 가 붙임)
const AI_TOOLNAME = { Read: "파일 읽기", Glob: "파일 찾기", Grep: "내용 찾기", Bash: "계산·조회", Write: "메모 쓰기", Edit: "메모 고치기", WebSearch: "웹 검색", WebFetch: "웹페이지 읽기", ToolSearch: "도구 준비" };
async function aiPing() {
  try { const r = await fetch(AI_URL + "/ping", { cache: "no-store" }); AI.ok = r.ok ? await r.json() : false; } catch { AI.ok = false; }
  return AI.ok;
}
/** 연결 프로그램 켜기: 꺼져 있으면 kospi-ask:// 주소(집 PC 윈도우에 등록됨)로 켜고 최대 20초 기다림. 누를 때(사용자 동작)만 부름 */
function aiWake() {
  return AI.waking ||= (async () => {
    if (!(await aiPing())) {
      AI.launching = true; aiRender();
      location.href = "kospi-ask://start";
      for (let i = 0; i < 20 && !(await aiPing()); i++) await new Promise(r => setTimeout(r, 1000));
      AI.launching = false;
    }
    AI.waking = null; aiRender(); return AI.ok;
  })();
}
function aiContext() {   // 지금 보는 화면을 질문 앞에 붙여 줌 ('이거' 같은 말을 알아듣게)
  const menu = { home: "홈", screen: "스크리너", stock: "종목 차트", watch: "관심", reports: "리포트", sectors: "섹터", flow: "수급·매크로", cal: "일정", journal: "투자일지" }[location.hash.slice(1) || "home"] || location.hash;
  const t = store.get("stock", null), s = t && S.byT?.[t];
  return `[사이트에서 지금 보는 화면: ${menu}${menu === "종목 차트" && s ? ` · ${s.n}(${t})` : ""} · 사이트 데이터 기준일 ${S.meta?.asof}]\n`;
}
/** 보내기: 답하는 중이면 대기열에 넣고(그때 보던 화면도 같이 기억), 앞 답이 끝나면 차례로 보냄 */
function aiSend(text, now = false) {
  const imgs = AI.att; if (!text.trim() && !imgs.length) return;
  if (!text.trim()) text = "이 이미지 봐 줘";
  AI.att = []; aiAttDraw();
  AI.stick = true;   // 내가 보낼 때만 맨 아래로 (답이 갱신될 때는 보던 자리 그대로)
  const item = { q: text, ctx: aiContext(), imgs };
  if (AI.busy && now) { AI.now = item; AI.ctl?.abort(); aiRender(); return; }   // 지금 보내기: 앞 답 멈추고 바로
  if (AI.busy) { AI.queue.push(item); aiRender(); return; }
  aiAsk(text, item.ctx, imgs);
}
/* 이미지 붙이기: 붙여넣기(Ctrl+V)·끌어다 놓기·📎. 큰 사진은 긴 변 1800px 로 줄여서 보냄 */
function aiAttAdd(files) {
  [...files].filter(f => /^image\//.test(f.type)).slice(0, 6 - AI.att.length).forEach(f => {
    const rd = new FileReader();
    rd.onload = () => { const im = new Image(); im.onload = () => {
      const k = Math.min(1, 1800 / Math.max(im.width, im.height)); let url = rd.result;
      if (k < 1 || f.size > 3e6) { const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); url = c.toDataURL(f.type === "image/png" && f.size < 3e6 ? "image/png" : "image/jpeg", 0.88); }
      AI.att.push({ name: f.name || "image", data: url }); aiAttDraw(); aiBtn(); }; im.src = rd.result; };
    rd.readAsDataURL(f); });
}
function aiAttDraw() {
  const box = $("#aiatt"); if (!box) return;
  box.hidden = !AI.att.length;
  box.innerHTML = AI.att.map((a, i) => `<span class="aithumb"><img src="${a.data}" alt=""><button type="button" data-unatt="${i}" title="빼기">✕</button></span>`).join("")
    + (AI.att.length && AI.ok && (AI.ok.version || 0) < 12 ? `<span class="small muted">집 PC 연결 프로그램이 옛 버전이라 이미지는 아직 못 보내요 (30분 안에 저절로 새 버전으로 바뀌어요)</span>` : "");
  box.querySelectorAll("[data-unatt]").forEach(b => b.onclick = () => { AI.att.splice(+b.dataset.unatt, 1); aiAttDraw(); aiBtn(); });
}
async function aiAsk(text, ctx = aiContext(), imgs = []) {
  if (AI.busy || !text.trim()) return;
  if (!(await aiWake())) { aiRender(); return; }
  AI.busy = true; const turn = { q: text, imgs: imgs.map(a => a.data), steps: [], answer: "", effort: { low: "낮음", medium: "보통", high: "높음", xhigh: "아주 높음", max: "최대" }[store.get("aieffort", "")] }; AI.msgs.push(turn); AI.stick = true; aiRender();   // 새 질문이 올라갈 때만 맨 아래로
  AI.ctl = new AbortController();
  try {
    const r = await fetch(AI_URL + "/ask", { method: "POST", headers: { "content-type": "application/json" }, signal: AI.ctl.signal,
      body: JSON.stringify({ q: ctx + text, shown: text, cid: AI.cid ||= newCid(), session: AI.session, model: store.get("aimodel2", "") || undefined, effort: store.get("aieffort", "") || undefined, images: imgs.length ? imgs.map(a => ({ name: a.name, data: a.data })) : undefined }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === "ping") { turn.wait = ev.sec; aiRender(); continue; }
        if (ev.session_id) AI.session = ev.session_id;
        if (ev.type === "system" && ev.model) turn.model = ev.model;
        if (ev.type === "assistant") for (const b of ev.message?.content || []) {
          if (b.type === "tool_use") turn.steps.push((AI_TOOLNAME[b.name] || b.name) + (b.input?.file_path ? " – " + b.input.file_path.split(/[\\/]/).pop() : b.input?.command ? " – " + String(b.input.command).slice(0, 60) : b.input?.query ? " – " + String(b.input.query).slice(0, 60) : b.input?.url ? " – " + String(b.input.url).slice(0, 80) : ""));
          if (b.type === "text" && b.text.trim()) turn.answer = b.text; }
        if (ev.type === "result") { if (ev.result) turn.answer = ev.result; if (ev.is_error) turn.answer = "⚠ " + (ev.result || "오류"); turn.cost = ev.total_cost_usd; }
        if (ev.type === "log" && /error|오류|login|로그인/i.test(ev.text)) turn.steps.push("⚠ " + ev.text.slice(0, 160));
        aiRender(); } }
  } catch (e) {
    if (e.name === "AbortError") turn.answer = turn.answer || "(중단했어요)";
    else { const alive = await aiPing(); turn.answer = (turn.answer ? turn.answer + "\n\n" : "") + (alive
      ? "⚠ 답을 받는 중에 연결이 끊겼어요. 한 번 더 물어봐 주세요. 계속 그러면 kospi 폴더의 ask_server.log 마지막 줄을 알려 주세요."
      : "⚠ 집 PC 연결 프로그램이 꺼졌거나 다시 켜지는 중이에요 (kospi.bat 이 돌 때 새 버전으로 바뀌어요). 잠시 뒤 다시 물어봐 주세요."); } }
  AI.busy = false; AI.ctl = null; AI.list = null; aiRender();
  const nx = AI.now || AI.queue.shift(); AI.now = null; if (nx) setTimeout(() => aiAsk(nx.q, nx.ctx, nx.imgs || []));   // 대기열 다음 질문 (멈춤을 눌러도 대기열은 이어서 보냄 — 빼려면 ✕)
}
/* 답에 나온 파일 경로(notes/…md, uploads/…png 등)를 누르면 열리게 (Windows 의 \ 경로도) */
const aiLinkFiles = s => s.replace(/((?:notes|uploads|charts|tmp)[\\/][^\s<>"'`|,()\[\]]*?\.(?:md|txt|csv|json|png|jpe?g|webp|gif))(?![\w.])/gi,
  (m, f) => `<a href="#" class="aifile" data-file="${f.replace(/\\/g, "/")}">${f}</a>`);
/* 간단 마크다운: 굵게·목록·표·줄바꿈 */
async function aiFile(path) {
  document.getElementById("aifilev")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="aifilev" class="aibigv"><div class="box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b>${esc(path)}</b><button id="aifilex">✕ 닫기</button></div><div id="aifileb" class="aifileb"><p class="loading">불러오는 중…</p></div></div></div>`);
  const v = $("#aifilev"), close = () => { const im = v.querySelector("img"); if (im) URL.revokeObjectURL(im.src); v.remove(); };
  $("#aifilex").onclick = close; v.onclick = e => { if (e.target === v) close(); };
  const body = $("#aifileb");
  body.onclick = e => { const fl = e.target.closest("[data-file]"); if (fl) { e.preventDefault(); aiFile(fl.dataset.file); } };   // 메모 안의 다른 파일 경로도
  try {
    const r = await fetch(AI_URL + "/file?path=" + encodeURIComponent(path), { cache: "no-store" });
    if (r.status === 404 && !(AI.ok?.version >= 13)) throw new Error("집 PC 연결 프로그램이 옛 버전이에요 (30분 안에 저절로 새 버전으로 바뀌어요)");
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
    if ((r.headers.get("content-type") || "").startsWith("image/")) { body.innerHTML = `<img src="${URL.createObjectURL(await r.blob())}" alt="" style="max-width:100%">`; return; }
    const { text } = await r.json();
    body.innerHTML = /\.md$/i.test(path) ? `<div class="aim">${aiMd(text)}</div>` : `<pre>${esc(text)}</pre>`;
  } catch (e) { body.innerHTML = `<div class="empty small">${esc(e.message || "열 수 없어요")}</div>`; }
}
function aiMd(t) {
  const lines = esc(t).split("\n"), out = []; let tbl = null;
  const inline = s => aiLinkFiles(s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>"));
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
const aiModelName = m => { const x = String(m).match(/(opus|sonnet|haiku|fable|mythos)-(\d+)-(\d+)/i); return x ? x[1][0].toUpperCase() + x[1].slice(1) + " " + x[2] + "." + x[3] : m; };
async function aiShowList() {
  AI.view = "list"; aiRender();
  try { const r = await fetch(AI_URL + "/chats"); AI.list = r.ok ? await r.json() : "old"; } catch { AI.list = "off"; }
  aiRender();
}
async function aiOpen(id) {
  try { const c = await (await fetch(AI_URL + "/chat?id=" + encodeURIComponent(id))).json();
    AI.cid = c.id; AI.session = c.session; AI.msgs = (c.turns || []).map(t => ({ ...t, effort: { low: "낮음", medium: "보통", high: "높음", xhigh: "아주 높음", max: "최대" }[t.effort] || t.effort, steps: (t.steps || []).map(x => x.replace(/^(\w+)/, m => AI_TOOLNAME[m] || m)) })); AI.view = "chat"; AI.stick = true; aiRender(); } catch {}
}
function aiRender() {
  const box = $("#aimsgs"); if (!box) return;
  $("#ailistb")?.classList.toggle("on", AI.view === "list");
  $("#aichartb")?.classList.toggle("on", AI.view === "charts");
  if (AI.view === "charts") return;
  if (AI.view === "list") {
    const L = AI.list;
    box.innerHTML = `<div class="aitool"><b>지난 대화</b> · 누르면 이어서 물을 수 있어요 (집 PC 의 kospi\\chats 폴더에 저장)</div>` + (L == null ? `<div class="aitool">불러오는 중…</div>`
      : L === "off" ? `<div class="aitool">집 PC 연결이 안 돼요.</div>` : L === "old" ? `<div class="aitool">집 PC 의 연결 프로그램이 옛 버전이에요. kospi.bat 을 한 번 돌리거나 재부팅하면 대화 기록이 생겨요.</div>`
      : !L.length ? `<div class="aitool">아직 저장된 대화가 없어요.</div>`
      : L.map(c => `<div class="aichat${c.id === AI.cid ? " cur" : ""}" data-id="${esc(c.id)}"><div><b>${esc(c.title || "(제목 없음)")}</b><small class="muted"> · ${esc(c.updated || "")} · ${c.n}번</small></div><button data-del="${esc(c.id)}" title="지우기">🗑</button></div>`).join(""));
    return;
  }
  const off = AI.launching ? `<div class="aitool" style="color:var(--ink)"><b>집 PC 의 연결 프로그램을 켜는 중…</b> (2~3초)<br>
    · 브라우저가 'kospi-ask 열기'를 물으면 허용해 주세요.</div>`
    : AI.ok === false ? `<div class="aitool" style="color:var(--ink)"><b>집 PC 의 Claude Code 와 연결이 안 돼요.</b> <button type="button" data-wake>켜기</button><br>
    · 이 기능은 <b>집 PC 의 브라우저</b>에서만 돼요 (내 Pro 구독으로 그 PC 의 Claude Code 가 답함).<br>
    · 연결 프로그램은 사이트에서 누를 때 켜지고, 사이트를 닫고 12분쯤 지나면 꺼져요.<br>
    · [켜기]로도 안 되면 kospi.bat 을 한 번 돌려 주세요 (켜는 주소를 PC 에 등록해요).</div>` : "";
  const keep = box.scrollTop;
  const thumbs = t => t.imgs?.length ? `<div class="aimgs">${t.imgs.map(u => `<img src="${u}" alt="">`).join("")}</div>` : t.images ? `<div class="aitool" style="align-self:flex-end">🖼 이미지 ${t.images}장</div>` : "";
  box.innerHTML = off + AI.msgs.map(t => `${thumbs(t)}<div class="aim me">${esc(t.q)}</div>
    ${t.steps.length ? `<div class="aitool">${t.steps.slice(-6).map(s => "· " + esc(s)).join("<br>")}${t.steps.length > 6 ? `<br>· … 외 ${t.steps.length - 6}개` : ""}</div>` : ""}
    ${t.answer ? `<div class="aim">${aiMd(t.answer).replace(/\[\[chart:([A-Za-z0-9_-]+)\]\]/g, (m, id) => `<div class="aichart" data-chart="${id}"></div>`)}</div>` : ""}${t.model ? `<div class="aitool">모델: ${esc(aiModelName(t.model))}${t.effort ? " · 깊이 " + esc(t.effort) : ""}</div>` : ""}`).join("")
    + (AI.busy ? `<div class="aitool">Claude Code 가 데이터를 보는 중… ${AI.msgs.at(-1)?.wait ? AI.msgs.at(-1).wait + "초 지남" : "(보통 20초~2분)"}</div>` : "")
    + (AI.queue.length ? `<div class="aitool">대기 중 ${AI.queue.length}개 · ${AI.busy ? "앞 답이 끝나면 차례로 보내요" : "집 PC 연결이 되면 다음 질문을 보낼 때 같이 보내요"} (✕ 로 빼기)</div>`
      + AI.queue.map((x, i) => `<div class="aim me aiwait">${x.imgs?.length ? `🖼${x.imgs.length} ` : ""}${esc(x.q)}<button data-nowq="${i}" title="지금 답을 멈추고 이것부터 보내기">지금</button><button data-unq="${i}" title="대기열에서 빼기">✕</button></div>`).join("") : "")
    + (!AI.msgs.length && AI.ok ? `<div class="aitool">집 PC 의 Claude Code 가 kospi.db·사이트 데이터·지난 메모(notes)를 보고 답해요. 지금 보는 화면도 같이 알려 줘요.<br>예) "이 종목 최근 외국인 수급이랑 주가 같이 봐 줘", "이거 기억해: …"</div>` : "");
  aiCharts(box);
  box.scrollTop = AI.stick ? box.scrollHeight : keep; AI.stick = false;
  aiBtn();
}
function aiBtn() {   // 답하는 중: 입력이 있으면 '대기열에' + '지금 보내기', 비어 있으면 '멈춤'
  const b = $("#aisend"), has = !!$("#aiq")?.value.trim() || AI.att.length > 0; if (b) b.textContent = !AI.busy ? "보내기" : has ? "대기열에" : "멈춤";
  const n = $("#ainow"); if (n) n.hidden = !(AI.busy && has);
}
/* Claude 가 집 PC 의 charts/<id>.json 으로 남긴 그래프를 그림. 한 번 그린 건 다시 그리지 않고 옮겨 붙임 */
AI.chartEls = {};
async function aiChartData(id) { return (AI.chartData ||= {})[id] ||= fetch(AI_URL + "/chart?id=" + id).then(r => r.ok ? r.json() : null).catch(() => null); }
function aiDrawChart(host, c, height) {
  if (!c || !Array.isArray(c.x) || !Array.isArray(c.series)) { host.innerHTML = `<p class="small muted">그래프를 못 불러왔어요.</p>`; return; }
  const iso = c.x.every(x => /^\d{4}-\d{2}-\d{2}/.test(String(x)));
  host.innerHTML = `<div class="small"><b>${esc(c.title || "")}</b> <span class="muted">${esc(c.note || "")}${c.unit ? " · " + esc(c.unit) : ""}</span> <a href="#" data-big="1">크게 보기</a></div><div class="aich"></div>`;
  if (!iso) { host.querySelector(".aich").innerHTML = `<p class="small muted">날짜가 아닌 그래프는 아직 못 그려요.</p>`; return; }
  const left = c.series.filter(s => s.axis !== "right"), right = c.series.filter(s => s.axis === "right");
  const u = lineChart(host.querySelector(".aich"), c.x.map(x => String(x).slice(0, 10)), left.map(s => ({ label: s.name, data: s.data })), { height, ref: c.ref ?? null, focus: true });
  S.charts = S.charts.filter(x => x !== u);   // 화면 이동 때 지워지지 않게 (사이드바 것)
  if (right.length) host.querySelector(".aich").insertAdjacentHTML("beforeend", `<p class="small muted">오른쪽 축: ${right.map(s => esc(s.name)).join(", ")} (크게 보기에서 함께 봐요)</p>`);
  host.querySelector("[data-big]").onclick = e => { e.preventDefault(); aiBig(c); };
}
function aiBig(c) {   // 화면 가운데 크게 (오른쪽 축 포함)
  document.getElementById("aibigv")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="aibigv"><div class="box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b>${esc(c.title || "")}</b><button id="aibigx">✕ 닫기</button></div><div class="small muted">${esc(c.note || "")}</div><div id="aibigc"></div></div></div>`);
  const host = $("#aibigc"), xs = c.x.map(x => Date.parse(String(x).slice(0, 10) + "T00:00:00Z") / 1000), sub = css("--sub"), rule = css("--rule");
  const pal = [css("--ink"), css("--up"), css("--down"), "#b07d2a", "#7a52b3", "#2f8f9d", css("--accent"), css("--faint")], hasR = c.series.some(s => s.axis === "right");
  const u = new uPlot({ width: Math.max(320, host.clientWidth - 4), height: Math.min(560, innerHeight - 200), cursor: { drag: { x: true, y: false } }, focus: { alpha: 0.25 },
    scales: { x: { time: true }, y: {}, r: {} },
    axes: [{ stroke: sub, grid: { stroke: rule } }, { scale: "y", stroke: sub, grid: { stroke: rule }, size: 60 }, ...(hasR ? [{ scale: "r", side: 1, stroke: sub, grid: { show: false }, size: 60 }] : [])],
    series: [{ label: "날짜", value: (uu, v) => v == null ? "–" : new Date(v * 1000).toISOString().slice(0, 10) },
      ...c.series.map((s, i) => ({ label: s.name, scale: s.axis === "right" ? "r" : "y", stroke: pal[i % pal.length], width: 1.8, spanGaps: true, dash: s.axis === "right" ? [5, 4] : undefined, points: { show: false } }))],
    hooks: { setSelect: [uu => { if (uu.select.width > 10) uu.setScale("x", { min: uu.posToVal(uu.select.left, "x"), max: uu.posToVal(uu.select.left + uu.select.width, "x") }); uu.setSelect({ width: 0, height: 0 }, false); }] },
  }, [xs, ...c.series.map(s => s.data)], host);
  host.ondblclick = () => u.setScale("x", { min: xs[0], max: xs.at(-1) });
  const close = () => { u.destroy(); $("#aibigv")?.remove(); };
  $("#aibigx").onclick = close; $("#aibigv").onclick = e => { if (e.target.id === "aibigv") close(); };
}
function aiCharts(box) {
  box.querySelectorAll(".aichart[data-chart]").forEach(async ph => {
    const id = ph.dataset.chart;
    if (AI.chartEls[id]) { ph.replaceWith(AI.chartEls[id]); return; }
    const el = document.createElement("div"); el.className = "aichart"; AI.chartEls[id] = el; ph.replaceWith(el);
    el.innerHTML = `<p class="small muted">그래프 불러오는 중…</p>`;
    aiDrawChart(el, await aiChartData(id), 220);
  });
}
async function aiShowCharts() {
  AI.view = "charts"; aiRender();
  let L; try { const r = await fetch(AI_URL + "/charts"); L = r.ok ? await r.json() : "old"; } catch { L = "off"; }
  const box = $("#aimsgs"); if (!box || AI.view !== "charts") return;
  box.innerHTML = `<div class="aitool"><b>Claude 가 만든 그래프</b> · 집 PC 의 kospi\\charts 폴더 · 누르면 크게 봐요</div>` + (L === "off" ? `<div class="aitool">집 PC 연결이 안 돼요.</div>` : L === "old" ? `<div class="aitool">연결 프로그램이 곧 새 버전으로 바뀌어요 (30분 안에 저절로).</div>`
    : !L.length ? `<div class="aitool">아직 없어요. "현금 비중 규칙 백테스트 그래프로 보여 줘"처럼 물어보면 생겨요.</div>`
    : L.map(c => `<div class="aichat" data-chartid="${esc(c.id)}"><div><b>${esc(c.title || c.id)}</b><small class="muted"> · ${esc(c.at)}</small></div></div>`).join(""));
}
function aiLayout() {   // 사이드바가 열리면 본문을 그만큼 왼쪽으로 (가리지 않게). 좁은 화면은 전체 덮기
  const p = $("#aipanel"), open = p && !p.hidden && aiOn(), w = store.get("aiw", 460), wide = innerWidth >= 900;
  if (p) p.style.width = wide ? w + "px" : "100vw";
  document.body.style.paddingRight = open && wide ? w + "px" : "";
  requestAnimationFrame(() => dispatchEvent(new Event("resize")));
}
function aiInit() {
  if ($("#aifab")) return;
  document.body.insertAdjacentHTML("beforeend", `<button id="aifab" title="집 PC 의 Claude Code 에게 묻기">Claude에게 묻기</button>
    <aside id="aipanel" hidden><div id="aigrip" title="끌어서 너비 조절"></div>
      <div class="aihead"><button id="ailistb" title="지난 대화">☰ 대화</button><button id="aichartb" title="Claude 가 만든 그래프">📈 그래프</button><b>Claude <small class="muted">집 PC</small></b>
        <button id="aiclear" title="새 대화">＋ 새 대화</button><button id="aiclose" title="닫기">✕</button></div>
      <div class="aihead aiopts"><select id="aimodel" aria-label="모델">${[["", "모델: 기본 (Claude Code 설정)"], ["opus", "Opus 5.5"], ["sonnet", "Sonnet 5.5"], ["haiku", "Haiku 5.5"]].map(([k, l]) => `<option value="${k}" ${k === store.get("aimodel2", "") ? "selected" : ""}>${l}</option>`).join("")}</select>
        <select id="aieffort" aria-label="생각 깊이" title="생각 깊이 (높을수록 꼼꼼하지만 느리고 사용량이 많아요)">${[["", "깊이: 기본"], ["low", "깊이: 낮음"], ["medium", "깊이: 보통"], ["high", "깊이: 높음"], ["xhigh", "깊이: 아주 높음"], ["max", "깊이: 최대"]].map(([k, l]) => `<option value="${k}" ${k === store.get("aieffort", "") ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div id="aimsgs"></div>
      <div id="aiatt" hidden></div>
      <form id="aiform"><span class="aibtns"><button id="aiclip" type="button" title="이미지 붙이기 (Ctrl+V 붙여넣기·끌어다 놓기도 돼요)">📎</button><input id="aifile" type="file" accept="image/*" multiple hidden></span><textarea id="aiq" rows="3" placeholder="무엇이든 물어보세요 · 이미지는 Ctrl+V·끌어다 놓기 (Enter 보내기 · Shift+Enter 줄바꿈 · 답하는 중엔 Enter 대기열, Ctrl+Enter 지금 보내기)"></textarea><span class="aibtns"><button id="aisend" type="submit">보내기</button><button id="ainow" type="button" hidden title="지금 답을 멈추고 이 질문을 바로 보내요 (Ctrl+Enter)">지금 보내기</button></span></form></aside>`);
  const open = on => { $("#aipanel").hidden = !on; $("#aifab").hidden = on; store.set("aiopen", on); aiLayout(); };
  $("#aifab").onclick = async () => { open(true); $("#aiq").focus(); await aiWake(); };
  $("#aiclose").onclick = () => open(false);
  $("#aiclear").onclick = () => { if (!AI.busy) { AI.msgs = []; AI.queue = []; AI.session = null; AI.cid = null; AI.view = "chat"; aiRender(); $("#aiq").focus(); } };
  $("#ailistb").onclick = () => AI.view === "list" ? (AI.view = "chat", aiRender()) : aiShowList();
  $("#aichartb").onclick = () => AI.view === "charts" ? (AI.view = "chat", aiRender()) : aiShowCharts();
  $("#aimsgs").onclick = async e => { const d = e.target.closest("[data-del]"); if (d) { e.stopPropagation();
      await fetch(AI_URL + "/chat/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: d.dataset.del }) }).catch(() => {});
      if (AI.cid === d.dataset.del) { AI.cid = null; AI.session = null; AI.msgs = []; } return aiShowList(); }
    if (e.target.closest("[data-wake]")) { aiWake(); return; }
    const fl = e.target.closest("[data-file]"); if (fl) { e.preventDefault(); aiFile(fl.dataset.file); return; }
    const g = e.target.closest("[data-chartid]"); if (g) { const c = await aiChartData(g.dataset.chartid); if (c) aiBig(c); return; }
    const u = e.target.closest("[data-unq]"); if (u) { AI.queue.splice(+u.dataset.unq, 1); aiRender(); return; }
    const w = e.target.closest("[data-nowq]"); if (w) { const [x] = AI.queue.splice(+w.dataset.nowq, 1); if (x) { AI.now = x; AI.stick = true; AI.busy ? AI.ctl?.abort() : (AI.now = null, aiAsk(x.q, x.ctx, x.imgs || [])); } aiRender(); return; }
    const c = e.target.closest(".aichat"); if (c && !AI.busy) { AI.queue = []; aiOpen(c.dataset.id); } };
  $("#aimodel").onchange = e => store.set("aimodel2", e.target.value);
  $("#aieffort").onchange = e => store.set("aieffort", e.target.value);
  $("#aiform").onsubmit = e => { e.preventDefault(); const q = $("#aiq").value;
    if (AI.busy && !q.trim() && !AI.att.length) { AI.ctl?.abort(); return; }   // 빈 칸에서 누르면 지금 답 멈춤
    $("#aiq").value = ""; AI.view = "chat"; aiSend(q); aiBtn(); };
  const sendNow = () => { const q = $("#aiq").value; if (!q.trim() && !AI.att.length) return; $("#aiq").value = ""; AI.view = "chat"; aiSend(q, true); aiBtn(); };
  $("#ainow").onclick = sendNow;
  $("#aiq").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault();
    if (!$("#aiq").value.trim() && !AI.att.length) return; if (e.ctrlKey || e.metaKey) sendNow(); else $("#aiform").requestSubmit(); } };
  $("#aiq").oninput = aiBtn;
  $("#aiclip").onclick = () => $("#aifile").click();
  $("#aifile").onchange = e => { aiAttAdd(e.target.files); e.target.value = ""; };
  $("#aiq").onpaste = e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.some(f => /^image\//.test(f.type))) { e.preventDefault(); aiAttAdd(fs); } };
  const pnl = $("#aipanel");
  pnl.ondragover = e => { if ([...(e.dataTransfer?.items || [])].some(x => x.kind === "file")) { e.preventDefault(); pnl.classList.add("aidrop"); } };
  pnl.ondragleave = e => { if (e.target === pnl || !pnl.contains(e.relatedTarget)) pnl.classList.remove("aidrop"); };
  pnl.ondrop = e => { pnl.classList.remove("aidrop"); if (e.dataTransfer?.files?.length) { e.preventDefault(); aiAttAdd(e.dataTransfer.files); } };
  // 너비 조절
  $("#aigrip").onpointerdown = e => { e.preventDefault(); const move = ev => { store.set("aiw", Math.round(Math.min(innerWidth * 0.7, Math.max(320, innerWidth - ev.clientX)))); aiLayout(); };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up); };
  addEventListener("resize", () => { const p = $("#aipanel"); if (p && !p.hidden && aiOn()) { const w = store.get("aiw", 460), wide = innerWidth >= 900; p.style.width = wide ? w + "px" : "100vw"; document.body.style.paddingRight = wide ? w + "px" : ""; } });
  if (store.get("aiopen", false)) open(true);
  if (aiOn()) aiPing().then(aiRender);   // 켜져 있는지만 (켜기는 누를 때). 로그인 전이면 로그인할 때 renderUser 가 부름
  // 사이트가 열려 있는 동안 5분마다 신호 → 연결 프로그램이 안 꺼짐 (닫으면 12분 뒤 스스로 꺼짐)
  clearInterval(AI.beat); AI.beat = setInterval(() => { if (AI.ok && aiOn()) aiPing(); }, 5 * 60e3);
}
