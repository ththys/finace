/* ---------------- Claude에게 묻기 → 집 PC 의 Claude Code (내 Pro 구독) ----------------
   집 PC 의 dashboard/ask_server.py(127.0.0.1:8765)가 `claude -p` 를 kospi 폴더에서 실행 → CLAUDE.md·kospi.db·notes/ 를 읽고 답함.
   그 PC 의 브라우저에서만 연결됨. 진행 상황은 줄 단위 JSON(stream-json) 으로 받음 */
const AI = { msgs: [], busy: false, session: null, ok: null, ctl: null };
const AI_URL = "http://127.0.0.1:8765";
const AI_TOOLNAME = { Read: "파일 읽기", Glob: "파일 찾기", Grep: "내용 찾기", Bash: "계산·조회", Write: "메모 쓰기", Edit: "메모 고치기" };
async function aiPing() {
  try { const r = await fetch(AI_URL + "/ping", { cache: "no-store" }); AI.ok = r.ok ? await r.json() : false; } catch { AI.ok = false; }
  return AI.ok;
}
function aiContext() {   // 지금 보는 화면을 질문 앞에 붙여 줌 ('이거' 같은 말을 알아듣게)
  const menu = { home: "홈", screen: "스크리너", stock: "종목 차트", watch: "관심", reports: "리포트", sectors: "섹터", flow: "수급·매크로", cal: "일정", journal: "투자일지" }[location.hash.slice(1) || "home"] || location.hash;
  const t = store.get("stock", null), s = t && S.byT?.[t];
  return `[사이트에서 지금 보는 화면: ${menu}${menu === "종목 차트" && s ? ` · ${s.n}(${t})` : ""} · 사이트 데이터 기준일 ${S.meta?.asof}]\n`;
}
async function aiAsk(text) {
  if (AI.busy || !text.trim()) return;
  if (!(await aiPing())) { aiRender(); return; }
  AI.busy = true; const turn = { q: text, steps: [], answer: "", effort: { low: "낮음", medium: "보통", high: "높음", xhigh: "아주 높음", max: "최대" }[store.get("aieffort", "")] }; AI.msgs.push(turn); aiRender();
  AI.ctl = new AbortController();
  try {
    const r = await fetch(AI_URL + "/ask", { method: "POST", headers: { "content-type": "application/json" }, signal: AI.ctl.signal,
      body: JSON.stringify({ q: aiContext() + text, session: AI.session, model: store.get("aimodel2", "") || undefined, effort: store.get("aieffort", "") || undefined }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.session_id) AI.session = ev.session_id;
        if (ev.type === "system" && ev.model) turn.model = ev.model;
        if (ev.type === "assistant") for (const b of ev.message?.content || []) {
          if (b.type === "tool_use") turn.steps.push((AI_TOOLNAME[b.name] || b.name) + (b.input?.file_path ? " – " + b.input.file_path.split(/[\\/]/).pop() : b.input?.command ? " – " + String(b.input.command).slice(0, 60) : ""));
          if (b.type === "text" && b.text.trim()) turn.answer = b.text; }
        if (ev.type === "result") { if (ev.result) turn.answer = ev.result; if (ev.is_error) turn.answer = "⚠ " + (ev.result || "오류"); turn.cost = ev.total_cost_usd; }
        if (ev.type === "log" && /error|오류|login|로그인/i.test(ev.text)) turn.steps.push("⚠ " + ev.text.slice(0, 160));
        aiRender(); } }
  } catch (e) { turn.answer = e.name === "AbortError" ? "(중단했어요)" : "⚠ 연결 오류: " + e.message; }
  AI.busy = false; AI.ctl = null; aiRender();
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
const aiModelName = m => { const x = String(m).match(/(opus|sonnet|haiku|fable|mythos)-(\d+)-(\d+)/i); return x ? x[1][0].toUpperCase() + x[1].slice(1) + " " + x[2] + "." + x[3] : m; };
function aiRender() {
  const box = $("#aimsgs"); if (!box) return;
  const off = AI.ok === false ? `<div class="aitool" style="color:var(--ink)"><b>집 PC 의 Claude Code 와 연결이 안 돼요.</b><br>
    · 이 기능은 <b>집 PC 의 브라우저</b>에서만 돼요 (내 Pro 구독으로 그 PC 의 Claude Code 가 답함).<br>
    · 집 PC 라면: kospi.bat 을 한 번 돌리면 연결 프로그램이 켜지고, 그다음부터는 컴퓨터 켤 때 저절로 켜져요.<br>
    · 그래도 안 되면 kospi 폴더의 <code>ask_server.py</code> 를 더블클릭.</div>` : "";
  box.innerHTML = off + AI.msgs.map(t => `<div class="aim me">${esc(t.q)}</div>
    ${t.steps.length ? `<div class="aitool">${t.steps.slice(-6).map(s => "· " + esc(s)).join("<br>")}${t.steps.length > 6 ? `<br>· … 외 ${t.steps.length - 6}개` : ""}</div>` : ""}
    ${t.answer ? `<div class="aim">${aiMd(t.answer)}</div>` : ""}${t.model ? `<div class="aitool">모델: ${esc(aiModelName(t.model))}${t.effort ? " · 깊이 " + esc(t.effort) : ""}</div>` : ""}`).join("")
    + (AI.busy ? `<div class="aitool">Claude Code 가 데이터를 보는 중… (보통 20초~2분)</div>` : "")
    + (!AI.msgs.length && AI.ok ? `<div class="aitool">집 PC 의 Claude Code 가 kospi.db·사이트 데이터·지난 메모(notes)를 보고 답해요. 지금 보는 화면도 같이 알려 줘요.<br>예) "이 종목 최근 외국인 수급이랑 주가 같이 봐 줘", "이거 기억해: …"</div>` : "");
  box.scrollTop = box.scrollHeight;
  const b = $("#aisend"); if (b) { b.textContent = AI.busy ? "멈춤" : "보내기"; }
}
function aiInit() {
  if ($("#aifab")) return;
  document.body.insertAdjacentHTML("beforeend", `<button id="aifab" title="집 PC 의 Claude Code 에게 묻기">Claude에게 묻기</button>
    <div id="aipanel" hidden><div class="aihead"><b>Claude <small class="muted">집 PC</small></b><select id="aimodel" aria-label="모델">${[["", "기본 (Claude Code 설정)"], ["opus", "Opus 5.5"], ["sonnet", "Sonnet 5.5"], ["haiku", "Haiku 5.5"]].map(([k, l]) => `<option value="${k}" ${k === store.get("aimodel2", "") ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select id="aieffort" aria-label="생각 깊이" title="생각 깊이 (높을수록 꼼꼼하지만 느리고 사용량이 많아요)">${[["", "깊이: 기본"], ["low", "깊이: 낮음"], ["medium", "깊이: 보통"], ["high", "깊이: 높음"], ["xhigh", "깊이: 아주 높음"], ["max", "깊이: 최대"]].map(([k, l]) => `<option value="${k}" ${k === store.get("aieffort", "") ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button id="aiclear" title="새 대화">새 대화</button><button id="aibig" title="크게/작게">⤢</button><button id="aiclose" title="닫기">✕</button></div>
      <div id="aimsgs"></div>
      <form id="aiform"><textarea id="aiq" rows="2" placeholder="무엇이든 물어보세요 (Enter 보내기, Shift+Enter 줄바꿈)"></textarea><button id="aisend" type="submit">보내기</button></form></div>`);
  $("#aifab").onclick = async () => { $("#aipanel").hidden = false; $("#aifab").hidden = true; await aiPing(); aiRender(); $("#aiq").focus(); };
  const big = on => { $("#aipanel").classList.toggle("big", on); store.set("aibig", on); };
  big(store.get("aibig", false));
  $("#aibig").onclick = () => big(!$("#aipanel").classList.contains("big"));
  $("#aiclose").onclick = () => { $("#aipanel").hidden = true; $("#aifab").hidden = false; };
  $("#aiclear").onclick = () => { if (!AI.busy) { AI.msgs = []; AI.session = null; aiRender(); } };
  $("#aimodel").onchange = e => store.set("aimodel2", e.target.value);
  $("#aieffort").onchange = e => store.set("aieffort", e.target.value);
  $("#aiform").onsubmit = e => { e.preventDefault(); if (AI.busy) { AI.ctl?.abort(); return; } const q = $("#aiq").value; $("#aiq").value = ""; aiAsk(q); };
  $("#aiq").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!AI.busy) $("#aiform").requestSubmit(); } };
}
