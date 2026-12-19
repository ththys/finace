/* 옵시디언처럼 '쓰면서 바로 보이는' 마크다운 편집기 (CodeMirror 6) → web/cmlive.js 로 묶음
   만들기: cd tools/cm && npm i && npm run build   (node_modules 는 저장소에 안 올림)
   커서가 없는 줄은 기호(##, **, ==, [링크](주소), > , - [ ])를 숨기고 꾸며 보여 주고, 커서가 들어간 줄은 원래 글자를 보여 줌. */
import { EditorState, EditorSelection } from "@codemirror/state";
import { EditorView, keymap, Decoration, ViewPlugin, WidgetType, placeholder as cmPlaceholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentMore, indentLess } from "@codemirror/commands";
import { markdownLanguage, deleteMarkupBackward } from "@codemirror/lang-markdown";
import { syntaxTree, indentUnit, syntaxHighlighting, HighlightStyle, LanguageSupport } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

const LI = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\]\s+)?(.*)$/;

const hl = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.6em", fontWeight: "700" },
  { tag: t.heading2, fontSize: "1.35em", fontWeight: "700" },
  { tag: t.heading3, fontSize: "1.15em", fontWeight: "700" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "var(--accent)" },
  { tag: t.url, color: "var(--sub)" },
  { tag: t.monospace, fontFamily: "ui-monospace,Consolas,monospace", fontSize: "0.92em" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--sub)" },
  { tag: t.quote, color: "var(--sub)" },
]);

class Bullet extends WidgetType {
  constructor(depth) { super(); this.depth = depth; }
  eq(o) { return o.depth === this.depth; }
  toDOM() { const s = document.createElement("span"); s.className = "cm-bullet"; s.textContent = ["•", "◦", "▪"][this.depth % 3]; return s; }
}
class Check extends WidgetType {
  constructor(on, pos) { super(); this.on = on; this.pos = pos; }
  eq(o) { return o.on === this.on && o.pos === this.pos; }
  toDOM(view) {
    const c = document.createElement("input"); c.type = "checkbox"; c.checked = this.on; c.className = "cm-check";
    c.onmousedown = e => e.preventDefault();
    c.onclick = e => { e.preventDefault(); view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.on ? " " : "x" } }); };
    return c;
  }
  ignoreEvent() { return true; }
}
class Label extends WidgetType {
  constructor(text, cls) { super(); this.text = text; this.cls = cls; }
  eq(o) { return o.text === this.text && o.cls === this.cls; }
  toDOM() { const s = document.createElement("span"); s.className = this.cls; s.textContent = this.text; return s; }
}
class Rule extends WidgetType { eq() { return true; } toDOM() { const h = document.createElement("span"); h.className = "cm-hr"; return h; } }
class Img extends WidgetType {
  constructor(src, alt, resolve) { super(); this.src = src; this.alt = alt; this.resolve = resolve; }
  eq(o) { return o.src === this.src; }
  toDOM() {
    const w = document.createElement("span"); w.className = "cm-img";
    const im = document.createElement("img"); im.alt = this.alt || "";
    const m = /^img:([\w-]+)$/.exec(this.src) || /^#img-([\w-]+)$/.exec(this.src);
    if (m && this.resolve) Promise.resolve(this.resolve(m[1])).then(u => { if (u) im.src = u; }).catch(() => {});
    else if (/^(https?:|data:)/.test(this.src)) im.src = this.src;
    w.appendChild(im); return w;
  }
}

const CALLOUT = { "핵심": "key", "메모": "memo", "주의": "warn" };

function livePreview(resolveImage) {
  const hide = Decoration.replace({});
  return ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = this.build(view); }
    update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view); }
    build(view) {
      const st = view.state, doc = st.doc, focus = view.hasFocus;
      const active = new Set();
      if (focus) for (const r of st.selection.ranges) { const a = doc.lineAt(r.from).number, b = doc.lineAt(r.to).number; for (let i = a; i <= b; i++) active.add(i); }
      const isAct = pos => active.has(doc.lineAt(pos).number);
      const head = st.selection.main.head;
      const deco = [];   // [from, to, Decoration]
      const add = (f, to, d) => deco.push([f, to, d]);
      const lines = new Set(), wiki = [], code = [];
      for (const { from, to } of view.visibleRanges)
        for (let p = from; p <= to;) { const l = doc.lineAt(p); for (const m of l.text.matchAll(/\[\[([^\]\n]+)\]\]/g)) wiki.push([l.from + m.index, l.from + m.index + m[0].length]); if (l.to + 1 > to) break; p = l.to + 1; }
      const inWiki = (a, b) => wiki.some(([s, e]) => a < e && b > s);
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(st).iterate({ from, to, enter: n => {
          const name = n.name;
          if ((name === "Link" || name === "LinkMark" || name === "LinkLabel") && inWiki(n.from, n.to)) return false;
          if (/^ATXHeading(\d)/.test(name)) { add(doc.lineAt(n.from).from, doc.lineAt(n.from).from, Decoration.line({ class: "cm-h cm-h" + name.slice(-1) })); return; }
          if (name === "HeaderMark" && /ATXHeading/.test(n.node.parent?.name || "")) {
            if (!isAct(n.from)) { let e = n.to; if (doc.sliceString(e, e + 1) === " ") e++; if (n.from < e) add(n.from, e, hide); }
            return;
          }
          if (name === "EmphasisMark" || name === "StrikethroughMark" || (name === "CodeMark" && n.node.parent?.name === "InlineCode")) { if (!isAct(n.from)) add(n.from, n.to, hide); return; }
          if (name === "InlineCode") { add(n.from, n.to, Decoration.mark({ class: "cm-icode" })); return; }
          if (name === "Link" && !isAct(n.from)) {
            const txt = doc.sliceString(n.from, n.to), m = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(txt);
            if (m && m[1]) { add(n.from, n.from + 1, hide); add(n.from + 1, n.from + 1 + m[1].length, Decoration.mark({ class: "cm-linktext" })); add(n.from + 1 + m[1].length, n.to, hide); return false; }
            return;
          }
          if (name === "Image") {
            const txt = doc.sliceString(n.from, n.to), m = /^!\[([^\]]*)\]\(([^)\s]*)[^)]*\)$/.exec(txt);
            if (m && !isAct(n.from) && m[2]) add(n.from, n.to, Decoration.replace({ widget: new Img(m[2], m[1], resolveImage) }));
            return false;
          }
          if (name === "HorizontalRule") { if (!isAct(n.from)) add(n.from, n.to, Decoration.replace({ widget: new Rule() })); return; }
          if (name === "CodeBlock") { code.push([n.from, n.to]); return false; }
          if (name === "FencedCode") {
            code.push([n.from, n.to]);
            for (let p = n.from; p <= n.to;) { const l = doc.lineAt(p); add(l.from, l.from, Decoration.line({ class: "cm-codeblock" })); if (l.to + 1 > n.to) break; p = l.to + 1; }
            return false;
          }
          if (name === "Blockquote") {
            const first = doc.lineAt(n.from), m = /^\s*>\s*\[!([^\]]+)\]/.exec(first.text), kind = m ? (CALLOUT[m[1]] || "memo") : null;
            for (let p = n.from; p <= n.to;) { const l = doc.lineAt(p); if (!lines.has(l.number)) { lines.add(l.number); add(l.from, l.from, Decoration.line({ class: kind ? "cm-callout cm-callout-" + kind : "cm-quote" })); } if (l.to + 1 > n.to) break; p = l.to + 1; }
            if (m && !isAct(first.from)) { const s = first.text.indexOf("[!"), e = first.text.indexOf("]", s) + 1; add(first.from + s, first.from + e, Decoration.replace({ widget: new Label(m[1], "cm-callout-label") })); }
            return;
          }
          if (name === "QuoteMark") { if (!isAct(n.from)) { let e = n.to; if (doc.sliceString(e, e + 1) === " ") e++; add(n.from, e, hide); } return; }
          if (name === "ListMark") {
            const item = n.node.parent, task = item?.getChild("Task"), mk = doc.sliceString(n.from, n.to);
            const near = focus && head >= n.from && head <= n.to + 1;
            if (task) { if (!near) { const e = Math.min(task.from, n.to + 1); add(n.from, e, hide); } return; }
            if (/^[-*+]$/.test(mk) && !near) {
              let depth = 0; for (let p = item?.parent; p; p = p.parent) if (p.name === "BulletList" || p.name === "OrderedList") depth++;
              add(n.from, n.to, Decoration.replace({ widget: new Bullet(Math.max(0, depth - 1)) }));
            } else add(n.from, n.to, Decoration.mark({ class: "cm-olmark" }));
            return;
          }
          if (name === "TaskMarker") {
            const on = /x/i.test(doc.sliceString(n.from, n.to)), near = focus && head > n.from && head < n.to;
            if (!near) add(n.from, n.to, Decoration.replace({ widget: new Check(on, n.from) }));
            if (on) { const l = doc.lineAt(n.from); if (n.to + 1 < l.to) add(n.to + 1, l.to, Decoration.mark({ class: "cm-done" })); }
            return;
          }
        } });
        // ==형광펜== 과 [[글 링크]] (코드 줄은 빼고)
        for (let p = from; p <= to;) {
          const l = doc.lineAt(p);
          if (!code.some(([a, b]) => l.from >= a && l.from <= b)) {
            const act = active.has(l.number);
            for (const m of l.text.matchAll(/==([^=\n]+)==/g)) {
              const s = l.from + m.index;
              if (!act) { add(s, s + 2, hide); add(s + m[0].length - 2, s + m[0].length, hide); }
              add(s + 2, s + m[0].length - 2, Decoration.mark({ class: "cm-hl" }));
            }
            for (const m of l.text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
              const s = l.from + m.index;
              if (!act) { add(s, s + 2, hide); add(s + m[0].length - 2, s + m[0].length, hide); }
              add(s + 2, s + m[0].length - 2, Decoration.mark({ class: "cm-wiki" }));
            }
          }
          if (l.to + 1 > to) break; p = l.to + 1;
        }
      }
      // 겹치는 숨김·바꿈은 앞의 것만 남기고, 나머지는 CodeMirror 가 순서대로 정리 (Decoration.set(…, true))
      deco.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
      const out = []; let lastRepEnd = -1;
      for (const [f, to, d] of deco) {
        const rep = d === hide || d.spec.widget !== undefined;
        if (rep) { if (f < lastRepEnd || f === to && !d.spec.widget) continue; lastRepEnd = to; }
        else if (!d.spec.attributes && d.spec.class && f === to && !String(d.spec.class).match(/^cm-(h|quote|callout|codeblock)/)) continue;
        out.push(f === to && !rep ? d.range(f) : d.range(f, to));
      }
      try { return Decoration.set(out, true); } catch (e) { console.warn("live preview", e); return Decoration.none; }
    }
  }, { decorations: v => v.decorations });
}

/* 번호 목록 다시 매기기: lineNo 가 속한 같은 깊이 묶음을 1부터 */
function renumberChanges(doc, lineNo) {
  const get = i => (i >= 1 && i <= doc.lines) ? doc.line(i) : null;
  const L = get(lineNo); if (!L) return [];
  const m0 = LI.exec(L.text); if (!m0 || !/\d/.test(m0[2])) return [];
  const ind = m0[1].length;
  const isItem = l => { const m = LI.exec(l.text); return m && m[1].length === ind && /\d/.test(m[2]); };
  const deeper = l => l.text.trim() !== "" && l.text.match(/^\s*/)[0].length > ind;
  let a = lineNo; while (get(a - 1) && (isItem(get(a - 1)) || deeper(get(a - 1)))) a--;
  while (!isItem(get(a))) a++;
  const ch = []; let n = 1;
  for (let i = a; get(i); i++) {
    const l = get(i);
    if (isItem(l)) { const m = LI.exec(l.text), want = (n++) + m[2].slice(-1); if (m[2] !== want) ch.push({ from: l.from + m[1].length, to: l.from + m[1].length + m[2].length, insert: want }); }
    else if (!deeper(l)) break;
  }
  return ch;
}
function renumberAround(view, lineNos) {
  for (const ln of lineNos) { const ch = renumberChanges(view.state.doc, ln); if (ch.length) view.dispatch({ changes: ch }); }
}
function listIndent(back) {
  return view => {
    const st = view.state, l = st.doc.lineAt(st.selection.main.from), l2 = st.doc.lineAt(st.selection.main.to);
    const isList = LI.test(l.text);
    if (!isList && st.selection.main.empty) { if (back) return false; view.dispatch(st.replaceSelection("    ")); return true; }
    (back ? indentLess : indentMore)(view);
    renumberAround(view, [l.number, l.number - 1, l2.number + 1]);
    return true;
  };
}
/* Enter: 목록·인용 이어 쓰기 (빈 항목이면 한 단계 바깥으로, 맨 바깥이면 목록 끝) */
function outerIndent(doc, lineNo, cur) {
  for (let i = lineNo - 1; i >= 1; i--) {
    const t = doc.line(i).text, m = LI.exec(t);
    if (m && m[1].length < cur) return m[1];
    if (t.trim() && !m && t.match(/^\s*/)[0].length < cur) break;
  }
  return "";
}
function enterKey(view) {
  const st = view.state, r = st.selection.main;
  if (!r.empty) return false;
  const line = st.doc.lineAt(r.head), m = LI.exec(line.text);
  const put = (from, to, insert, cursor) => view.dispatch({ changes: { from, to, insert }, selection: { anchor: cursor ?? from + insert.length }, scrollIntoView: true, userEvent: "input" });
  if (m) {
    const start = line.from + m[1].length + m[2].length + m[3].length;
    if (r.head < start) return false;
    const box = m[4] ? "[ ] " : "", ol = /\d/.test(m[2]);
    if (!m[5].trim() && r.head === line.to) {
      if (m[1].length) { const oi = outerIndent(st.doc, line.number, m[1].length); put(line.from, line.to, oi + m[2] + m[3] + (m[4] || "")); renumberAround(view, [line.number]); }
      else put(line.from, line.to, "\n");    // 목록 끝: 빈 줄 하나 두고 새 문단 (안 띄우면 앞 항목에 붙음)
      return true;
    }
    const mk = ol ? (parseInt(m[2]) + 1) + m[2].slice(-1) : m[2];
    put(r.head, r.head, "\n" + m[1] + mk + " " + box);
    if (ol) renumberAround(view, [line.number + 1]);
    return true;
  }
  const q = /^(\s*>\s?)(.*)$/.exec(line.text);
  if (q) {
    if (!q[2].trim() && r.head === line.to) { put(line.from, line.to, "\n"); return true; }
    put(r.head, r.head, "\n" + q[1]); return true;
  }
  put(r.head, r.head, "\n");
  return true;
}

function mkLiveEditor(parent, opts = {}) {
  let onChange = opts.onChange || (() => {});
  const wrap = (a, z, ph) => view => {
    const r = view.state.selection.main, sel = view.state.sliceDoc(r.from, r.to) || ph;
    view.dispatch({ changes: { from: r.from, to: r.to, insert: a + sel + z }, selection: EditorSelection.range(r.from + a.length, r.from + a.length + sel.length) });
    return true;
  };
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: opts.doc || "",
      extensions: [
        history(),
        indentUnit.of("    "),
        EditorView.lineWrapping,
        new LanguageSupport(markdownLanguage),
        syntaxHighlighting(hl),
        livePreview(opts.image),
        cmPlaceholder(opts.placeholder || ""),
        keymap.of([
          { key: "Enter", run: enterKey },
          { key: "Backspace", run: deleteMarkupBackward },
          { key: "Tab", run: listIndent(false) },
          { key: "Shift-Tab", run: listIndent(true) },
          { key: "Mod-b", run: wrap("**", "**", "굵은 글") },
          { key: "Mod-i", run: wrap("*", "*", "기울인 글") },
          { key: "Mod-k", run: wrap("[", "](https://)", "링크 글") },
          ...historyKeymap, ...defaultKeymap,
        ]),
        EditorView.updateListener.of(u => { if (u.docChanged) onChange(); }),
        EditorView.domEventHandlers({
          paste(e, v) {
            const fs = [...(e.clipboardData?.files || [])];
            if (fs.length && opts.files) { e.preventDefault(); opts.files(fs); return true; }
            const tx = e.clipboardData?.getData("text/plain");
            if (tx && /^[ \t]*[\u2022\u25cf\u25cb\u25e6\u25aa\u25ab\u25a0\u25a1\u00b7\u2219\u2023\u2043]\s?/m.test(tx)) {
              e.preventDefault();
              const fixed = tx.replace(/\r\n/g, "\n").replace(/^([ \t]*)[\u2022\u25cf\u25aa\u25a0\u2219\u2023\u2043]\s?/gm, "$1- ").replace(/^([ \t]*)[\u25cb\u25e6\u25ab\u25a1\u00b7]\s?/gm, (m, ind) => (ind || "    ") + "- ");
              v.dispatch(v.state.replaceSelection(fixed)); return true;
            }
            return false;
          },
          drop(e) { const fs = [...(e.dataTransfer?.files || [])]; if (fs.length && opts.files) { e.preventDefault(); opts.files(fs); return true; } return false; },
          dragover(e) { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); return true; } return false; },
        }),
      ],
    }),
  });

  const lineRange = () => { const st = view.state, r = st.selection.main, a = st.doc.lineAt(r.from), b = st.doc.lineAt(r.to > r.from && st.doc.sliceString(r.to - 1, r.to) === "\n" ? r.to - 1 : r.to); return [a, b]; };
  const api = {
    view,
    getValue: () => view.state.doc.toString(),
    setValue: s => { if (s === api.getValue()) return; const head = Math.min(view.state.selection.main.head, s.length);
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s }, selection: { anchor: head } }); },
    getSel: () => [view.state.selection.main.from, view.state.selection.main.to],
    setSel: (a, b = a) => { const n = view.state.doc.length; view.dispatch({ selection: EditorSelection.range(Math.min(a, n), Math.min(b, n)) }); },
    focus: () => view.focus(),
    wrap: (a, z, ph) => { wrap(a, z, ph)(view); view.focus(); },
    indent: back => { listIndent(back)(view); view.focus(); },
    toggleList: kind => {
      const [a, b] = lineRange(), lines = [];
      for (let i = a.number; i <= b.number; i++) lines.push(view.state.doc.line(i).text);
      const has = l => { const m = LI.exec(l); if (kind === "quote") return /^\s*>/.test(l);
        if (!m) return false; if (kind === "task") return !!m[4]; if (kind === "ol") return /\d/.test(m[2]) && !m[4]; return !/\d/.test(m[2]) && !m[4]; };
      const all = lines.filter(l => l.trim()).every(has); let n = 1;
      const out = lines.map(l => {
        if (!l.trim() && lines.length > 1) return l;
        const m = LI.exec(l), ind = m ? m[1] : l.match(/^\s*/)[0], text = m ? m[5] : l.trimStart();
        if (kind === "quote") return all ? l.replace(/^(\s*)>\s?/, "$1") : "> " + l;
        if (all) return ind + text;
        return ind + (kind === "ol" ? (n++) + ". " : kind === "task" ? "- [ ] " : "- ") + text;
      }).join("\n");
      view.dispatch({ changes: { from: a.from, to: b.to, insert: out }, selection: { anchor: a.from + out.length } });
      if (kind === "ol") renumberAround(view, [a.number]);
      view.focus();
    },
    setOnChange: f => { onChange = f; },
    destroy: () => view.destroy(),
  };
  return api;
}

window.mkLiveEditor = mkLiveEditor;
