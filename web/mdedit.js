/* 마크다운 글쓰기 칸 도우미 — 투자일지(journal)·공부 노트(study)가 같이 씀 (일반 스크립트, window.mdEdit)
   - Enter: 목록(-, *, 1., - [ ]) · 인용(>) 줄이면 다음 줄에 같은 표시를 이어 줌. 빈 항목에서 Enter 면 목록 끝(또는 한 단계 바깥으로)
   - Tab / Shift+Tab: 목록 줄 들여쓰기·내어쓰기 (번호는 단계마다 1부터 다시 매김)
   - 단추용 toggleList("ul"|"ol"|"task"|"quote"): 고른 줄들을 목록으로 / 이미 그 목록이면 해제
   - Ctrl+B 굵게, Ctrl+I 기울임, Ctrl+K 링크
   - 다른 곳에서 붙여 넣은 '• ○ ▪ ◦ ·' 글머리는 '- ' 로 바꿈
   한글 입력 중(조합 중)에는 아무것도 가로채지 않음. */
(function () {
  const LI = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\]\s+)?(.*)$/;
  const QT = /^(\s*>\s?)(.*)$/;

  /* 옵시디언처럼 쓰는 칸 (web/cmlive.js 가 있으면): 원래 textarea 는 숨기고 value·selectionStart·hidden 등을
     편집기와 이어 둬서, 화면 쪽 코드(임시 저장·이미지 넣기·미리보기)는 예전처럼 body.value 를 쓰면 됨 */
  function liveEdit(ta, onChange, opts) {
    const box = document.createElement("div"); box.className = "cmwrap";
    ta.insertAdjacentElement("afterend", box); ta.style.display = "none";
    const ed = window.mkLiveEditor(box, { doc: ta.value, placeholder: ta.placeholder, files: opts.files, image: opts.image,
      onChange: () => { ta.dispatchEvent(new Event("input", { bubbles: true })); onChange && onChange(); } });
    const def = (k, get, set) => Object.defineProperty(ta, k, { configurable: true, get, set });
    def("value", () => ed.getValue(), v => ed.setValue(String(v)));
    def("selectionStart", () => ed.getSel()[0], v => ed.setSel(v, Math.max(v, ed.getSel()[1])));
    def("selectionEnd", () => ed.getSel()[1], v => ed.setSel(Math.min(ed.getSel()[0], v), v));
    def("hidden", () => box.hidden, v => { box.hidden = !!v; });
    ta.focus = () => ed.focus();
    ta.setSelectionRange = (a, b) => ed.setSel(a, b);
    return { wrap: ed.wrap, toggleList: ed.toggleList, indent: ed.indent, renumber: () => {}, live: true, editor: ed };
  }

  function mdEdit(ta, onChange, opts = {}) {
    if (window.mkLiveEditor && !opts.plain) { try { return liveEdit(ta, onChange, opts); } catch (e) { console.warn("live editor", e); } }
    const changed = () => { ta.dispatchEvent(new Event("input", { bubbles: true })); onChange && onChange(); };
    const lineStart = (v, i) => v.lastIndexOf("\n", i - 1) + 1;
    const lineEnd = (v, i) => { const j = v.indexOf("\n", i); return j < 0 ? v.length : j; };
    // 글 전체를 바꾸되 되돌리기(Ctrl+Z)가 되게
    const replace = (s, e, text, selS, selE) => {
      ta.focus(); ta.setSelectionRange(s, e);
      if (!document.execCommand || !document.execCommand("insertText", false, text)) ta.setRangeText(text, s, e, "end");
      ta.setSelectionRange(selS ?? s + text.length, selE ?? selS ?? s + text.length); changed();
    };

    /* 커서가 있는 목록 묶음(같은 들여쓰기의 번호 목록)을 1부터 다시 매김. 더 깊은 줄은 건너뜀 */
    function renumber(pos) {
      const v = ta.value, lines = v.split("\n");
      let idx = v.slice(0, pos).split("\n").length - 1;
      const m0 = LI.exec(lines[idx]); if (!m0 || !/\d/.test(m0[2])) return;
      const ind = m0[1].length, isItem = l => { const m = LI.exec(l); return m && m[1].length === ind && /\d/.test(m[2]); };
      const deeper = l => l.trim() === "" ? false : (l.match(/^\s*/)[0].length > ind);
      let a = idx; while (a > 0 && (isItem(lines[a - 1]) || deeper(lines[a - 1]))) a--;
      while (!isItem(lines[a])) a++;
      let n = 1, out = lines.slice(), dirty = false;
      for (let i = a; i < lines.length; i++) {
        if (isItem(lines[i])) { const m = LI.exec(lines[i]); const want = n++ + m[2].slice(-1); if (m[2] !== want) { out[i] = m[1] + want + m[3] + (m[4] || "") + m[5]; dirty = true; } }
        else if (!deeper(lines[i])) break;
      }
      if (!dirty) return;
      const s = ta.selectionStart, e = ta.selectionEnd, nv = out.join("\n"), diff = nv.length - v.length;
      // 바뀐 부분만 갈아 끼움 (커서는 같은 줄 기준으로 유지)
      let p = 0; while (p < v.length && v[p] === nv[p]) p++;
      let q = 0; while (q < v.length - p && v[v.length - 1 - q] === nv[nv.length - 1 - q]) q++;
      replace(p, v.length - q, nv.slice(p, nv.length - q), s > p ? s + diff : s, e > p ? e + diff : e);
    }

    function onEnter(e) {
      const v = ta.value, s = ta.selectionStart;
      if (s !== ta.selectionEnd) return false;
      const ls = lineStart(v, s), le = lineEnd(v, s), line = v.slice(ls, le);
      const m = LI.exec(line);
      if (m) {
        if (s < ls + m[1].length + m[2].length + m[3].length) return false;   // 표시 앞에서 Enter 는 그냥 줄바꿈
        const ind = m[1], box = m[4] ? "[ ] " : "";
        if (!m[5].trim() && s === le) {          // 빈 항목: 한 단계 바깥으로, 맨 바깥이면 목록 끝
          if (ind.length) { const outInd = outerIndent(v, ls, ind.length); replace(ls, le, outInd + m[2] + m[3] + (m[4] || "")); renumber(ta.selectionStart); }
          else replace(ls, le, "");
          return true;
        }
        const mk = /\d/.test(m[2]) ? (parseInt(m[2]) + 1) + m[2].slice(-1) : m[2];
        replace(s, s, "\n" + ind + mk + " " + box);
        if (/\d/.test(m[2])) renumber(ta.selectionStart);
        return true;
      }
      const q = QT.exec(line);
      if (q) {
        if (!q[2].trim() && s === le) { replace(ls, le, ""); return true; }
        replace(s, s, "\n" + q[1]); return true;
      }
      return false;
    }
    // 바로 위에서 들여쓰기가 더 얕은 목록 줄의 들여쓰기 (없으면 0)
    function outerIndent(v, ls, cur) {
      const before = v.slice(0, ls).split("\n").reverse();
      for (const l of before) { const m = LI.exec(l); if (m && m[1].length < cur) return m[1]; if (l.trim() && !m && l.match(/^\s*/)[0].length < cur) break; }
      return "";
    }
    // 바로 위 같은 깊이 목록 줄의 '글 시작 위치' = 한 단계 안쪽 들여쓰기
    function innerIndent(v, ls, cur) {
      const before = v.slice(0, ls).split("\n").reverse();
      for (const l of before) { const m = LI.exec(l); if (m && m[1].length === cur) return " ".repeat(cur + m[2].length + m[3].length); if (m && m[1].length < cur) break; }
      return " ".repeat(cur + 2);
    }

    function onTab(back) {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const a = lineStart(v, s), b = lineEnd(v, e > s && v[e - 1] === "\n" ? e - 1 : e);
      const lines = v.slice(a, b).split("\n");
      if (!lines.some(l => LI.test(l)) && !(e > s)) return false;     // 목록이 아니고 고른 것도 없으면 Tab 그대로
      let off = a, firstShift = 0, total = 0;
      const out = lines.map((l, i) => {
        const cur = l.match(/^\s*/)[0].length; let ni;
        if (back) ni = LI.test(l) ? outerIndent(v, off, cur) : " ".repeat(Math.max(0, cur - 2));
        else ni = LI.test(l) ? innerIndent(v, off, cur) : " ".repeat(cur + 2);
        const nl = ni + l.slice(cur); if (i === 0) firstShift = nl.length - l.length; total += nl.length - l.length; off += l.length + 1; return nl;
      });
      const txt = out.join("\n"), first = v.slice(0, a).split("\n").length - 1;
      replace(a, b, txt, Math.max(a, s + firstShift), e + total);
      // 옮긴 줄의 묶음, 그 위(바깥) 묶음, 그 아래 남은 묶음 번호를 다시 매김
      [first, first - 1, first + lines.length].forEach(li => { if (li >= 0) renumber(posOfLine(li)); });
      return true;
    }

    function posOfLine(li) { const ls = ta.value.split("\n"); let p = 0; for (let i = 0; i < Math.min(li, ls.length - 1); i++) p += ls[i].length + 1; return p; }

    function wrap(a, z, ph) {
      const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e) || ph;
      replace(s, e, a + sel + z, s + a.length, s + a.length + sel.length);
    }

    function toggleList(kind) {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const a = lineStart(v, s), b = lineEnd(v, e > s && v[e - 1] === "\n" ? e - 1 : e);
      const lines = v.slice(a, b).split("\n");
      const has = l => { const m = LI.exec(l); if (kind === "quote") return /^\s*>/.test(l);
        if (!m) return false; if (kind === "task") return !!m[4]; if (kind === "ol") return /\d/.test(m[2]) && !m[4]; return !/\d/.test(m[2]) && !m[4]; };
      const all = lines.filter(l => l.trim()).every(has);
      let n = 1;
      const out = lines.map(l => {
        if (!l.trim() && lines.length > 1) return l;
        const m = LI.exec(l), ind = m ? m[1] : l.match(/^\s*/)[0], text = m ? m[5] : (kind === "quote" ? l.replace(/^\s*>\s?/, "") : l.trimStart());
        if (kind === "quote") return all ? l.replace(/^(\s*)>\s?/, "$1") : "> " + l;
        if (all) return ind + text;
        return ind + (kind === "ol" ? (n++) + ". " : kind === "task" ? "- [ ] " : "- ") + text;
      });
      const txt = out.join("\n");
      replace(a, b, txt, a + txt.length);
      if (kind === "ol" && !all) renumber(a);
    }

    let plainBreak = false;   // Shift+Enter 등은 그냥 줄바꿈
    ta.addEventListener("keydown", e => {
      plainBreak = e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey);
      if (e.isComposing || e.keyCode === 229) return;          // 한글 조합 중
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { if (onEnter(e)) e.preventDefault(); return; }
      if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) { if (onTab(e.shiftKey)) e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const k = e.key.toLowerCase();
        if (k === "b") { e.preventDefault(); wrap("**", "**", "굵은 글"); }
        else if (k === "i") { e.preventDefault(); wrap("*", "*", "기울인 글"); }
        else if (k === "k") { e.preventDefault(); wrap("[", "](https://)", "링크 글"); }
      }
    });
    // 휴대폰 키보드: Enter 가 keydown 으로 안 잡히는 때(한글 조합 등)를 대비해 입력 직전에도 한 번 더
    ta.addEventListener("beforeinput", e => {
      if (e.isComposing || plainBreak) { plainBreak = false; return; }
      if ((e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") && onEnter(e)) e.preventDefault();
    });
    ta.addEventListener("paste", e => {
      if (e.clipboardData?.files?.length) return;                  // 이미지는 각 화면이 처리
      const t = e.clipboardData?.getData("text/plain"); if (!t || !/^[ \t]*[\u2022\u25cf\u25cb\u25e6\u25aa\u25ab\u25a0\u25a1\u00b7\u2219\u2023\u2043]\s?/m.test(t)) return;
      e.preventDefault();
      const fixed = t.replace(/\r\n/g, "\n").replace(/^([ \t]*)[\u2022\u25cf\u25aa\u25a0\u2219\u2023\u2043]\s?/gm, "$1- ").replace(/^([ \t]*)[\u25cb\u25e6\u25ab\u25a1\u00b7]\s?/gm, (m, ind) => (ind || "  ") + "- ");
      replace(ta.selectionStart, ta.selectionEnd, fixed);
    });
    return { wrap, toggleList, indent: back => { if (!onTab(back)) { const v = ta.value, ls = lineStart(v, ta.selectionStart);
        replace(ls, ls, back ? "" : "  "); } }, renumber: () => renumber(ta.selectionStart) };
  }

  /* 쓰기 / 미리보기 / 나란히 (넓은 화면에서 왼쪽 쓰기·오른쪽 바로 보기). 선택은 기억 */
  function mdModes({ body, preview, wrapEl, buttons, render, onMode }) {
    let timer = null, mode = "w";
    const live = () => { clearTimeout(timer); timer = setTimeout(() => { if (mode === "s") render(preview); }, 250); };
    body.addEventListener("input", live);
    const set = m => {
      mode = m; try { localStorage.setItem("md_mode", m === "p" ? "w" : m); } catch {}
      Object.entries(buttons).forEach(([k, b]) => b && b.classList.toggle("on", k === m));
      wrapEl.classList.toggle("split", m === "s");
      body.hidden = m === "p"; preview.hidden = m === "w";
      if (m !== "w") render(preview);
      onMode && onMode(m);
    };
    Object.entries(buttons).forEach(([k, b]) => b && (b.onclick = e => { e.preventDefault(); set(k); }));
    let saved = "w"; try { saved = localStorage.getItem("md_mode") || "w"; } catch {}
    set(saved === "s" && innerWidth > 760 ? "s" : "w");
    return { set };
  }

  /* 보기 화면: 체크 목록 줄에 표시 붙이기 (글머리 점 없애기) — 그린 뒤에 불러 줌 */
  function mdTidy(el) { el && el.querySelectorAll("li > input[type=checkbox]:first-child").forEach(cb => cb.parentElement.classList.add("mdtask")); }

  window.mdEdit = mdEdit;
  window.mdTidy = mdTidy;
  window.mdModes = mdModes;
  window.MD_LIST_CSS = `
.body ul,.body ol{padding-left:1.6em;margin:6px 0}
.body li{margin:2px 0}
.body li>p{margin:0}
.body li>ul,.body li>ol{margin:2px 0}
.body ul ul{list-style:circle}.body ul ul ul{list-style:square}
.body ol ol{list-style:lower-alpha}.body ol ol ol{list-style:lower-roman}
.body li.mdtask{list-style:none;margin-left:-1.3em}
.form .body input[type=checkbox],.body input[type=checkbox]{width:auto;height:auto;padding:0;border:0;margin:0 6px 0 0;vertical-align:-2px;display:inline-block}
.edwrap.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:start}
.edwrap.split #preview{border:1px solid var(--line);border-radius:8px;padding:8px 14px;max-height:75vh;overflow:auto;position:sticky;top:70px}
.edwrap.split textarea#body{min-height:60vh}
@media (max-width:760px){.edwrap.split{display:block}#tS{display:none}}
.cmwrap .cm-editor{border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:15px/1.75 "Noto Sans KR",system-ui,sans-serif}
.cmwrap .cm-editor.cm-focused{outline:none;border-color:var(--accent)}
.cmwrap .cm-scroller{min-height:420px;font-family:inherit;line-height:inherit}
.edwrap.split .cmwrap .cm-scroller{min-height:60vh}
.cmwrap .cm-content{padding:12px 14px;caret-color:var(--ink)}
.cmwrap .cm-placeholder{color:var(--sub)}
.cmwrap .cm-bullet{color:var(--sub);display:inline-block;min-width:.8em;text-align:center}
.cmwrap .cm-olmark{color:var(--sub)}
.cmwrap input.cm-check{width:auto;height:auto;padding:0;border:0;margin:0 6px 0 0;vertical-align:-2px;cursor:pointer;display:inline-block}
.cmwrap .cm-done{color:var(--sub);text-decoration:line-through}
.cmwrap .cm-hl{background:rgba(245,183,0,.35);border-radius:2px}
.cmwrap .cm-wiki,.cmwrap .cm-linktext{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.cmwrap .cm-icode{background:var(--bg);border-radius:4px;padding:0 3px}
.cmwrap .cm-quote{border-left:3px solid var(--accent);padding-left:12px;color:var(--sub)}
.cmwrap .cm-callout{border-left:4px solid var(--watch,var(--accent));background:var(--accent-soft,rgba(127,127,127,.08));padding-left:12px}
.cmwrap .cm-callout-key{border-left-color:var(--accent)}.cmwrap .cm-callout-warn{border-left-color:var(--warn,#d9822b)}
.cmwrap .cm-callout-label{font-weight:700}
.cmwrap .cm-codeblock{background:var(--bg);font-family:ui-monospace,Consolas,monospace;font-size:.92em}
.cmwrap .cm-hr{display:inline-block;width:100%;border-top:1px solid var(--line);vertical-align:middle}
.cmwrap .cm-img img{max-width:100%;max-height:360px;border-radius:6px;display:block;margin:4px 0}
.cmwrap .cm-h1,.cmwrap .cm-h2{padding-top:6px}`;
  const st = document.createElement("style"); st.textContent = window.MD_LIST_CSS; document.head.appendChild(st);
})();
