"""사이트의 [Claude에게 묻기] ↔ 이 PC 의 Claude Code 연결 (내 Pro 구독으로, 이 폴더의 CLAUDE.md·kospi.db·notes/ 를 씀)

python ask_server.py        # 보통은 컴퓨터 켤 때 자동으로 창 없이 켜짐 (collect.py 가 시작프로그램에 등록)

- 127.0.0.1:8765 에서만 받음 (이 PC 의 브라우저만). 사이트 주소에서 온 요청만 처리.
- 질문마다 `claude -p` 를 이 폴더에서 실행하고 진행 상황을 한 줄씩(JSON) 돌려줌. 같은 대화는 --resume 으로 이어감.
- Claude 가 쓸 수 있는 도구: 읽기·찾기·python 실행·notes/ 에 메모 쓰기 (CLAUDE.md 의 규칙대로).
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 8765
ALLOWED = ("https://ththys.github.io", "http://localhost", "http://127.0.0.1")
TOOLS = ["Read", "Glob", "Grep", "Write", "Edit", "Bash(python:*)", "Bash(python -c:*)", "Bash(sqlite3:*)",
         "WebSearch", "WebFetch"]   # 웹 검색·웹페이지 읽기 (공시·제도 확인용, 사용자 요청 2026-12-04)
VERSION = 14
CHARTS = os.path.join(HERE, "charts")   # Claude 가 만든 그래프 데이터 (사이트가 그려 줌)
CHATS = os.path.join(HERE, "chats")   # 대화 기록 (이 PC 에만, 대화 하나 = json 하나)
UPLOADS = os.path.join(HERE, "uploads")   # 사이트 채팅에 붙인 이미지 (Claude 가 Read 로 봄, 30일 지나면 지움)
IMG_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}
MODELS = {"opus": "claude-opus-5-5", "sonnet": "claude-sonnet-5-5", "haiku": "claude-haiku-5-5"}
EFFORTS = ("low", "medium", "high", "xhigh", "max")


def claude_cmd():
    exe = shutil.which("claude") or shutil.which("claude.cmd")
    if not exe:
        for p in (os.path.expandvars(r"%USERPROFILE%\.local\bin\claude.exe"), os.path.expandvars(r"%APPDATA%\npm\claude.cmd")):
            if os.path.exists(p):
                exe = p
    return exe


def conda_env():
    """Claude 가 부르는 python 이 이 서버를 돌리는 Anaconda python(pandas·scipy 있음)이 되게 PATH 맨 앞에 넣음.
    Anaconda 는 보통 PATH 에 없어서, 그냥 두면 다른 python(numpy 만 있는 것 등)이 잡힘."""
    env = {**os.environ, "PYTHONUTF8": "1"}
    base = os.path.dirname(sys.executable)
    dirs = [base, os.path.join(base, "Scripts"), os.path.join(base, "Library", "bin"),
            os.path.join(base, "Library", "usr", "bin"), os.path.join(base, "Library", "mingw-w64", "bin")]
    env["PATH"] = os.pathsep.join([d for d in dirs if os.path.isdir(d)] + [env.get("PATH", "")])
    if os.path.isdir(os.path.join(base, "conda-meta")):
        env["CONDA_PREFIX"] = base
    return env


def save_images(imgs, cid):
    """사이트가 보낸 이미지(data URL)를 uploads/ 에 저장 → Claude 에게 줄 상대 경로 목록. 최대 6장, 한 장 15MB"""
    out = []
    os.makedirs(UPLOADS, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    for i, im in enumerate((imgs or [])[:6]):
        m = re.match(r"data:(image/[a-z]+);base64,(.+)$", str(im.get("data", "") if isinstance(im, dict) else im), re.S)
        if not m or m.group(1) not in IMG_EXT:
            continue
        raw = base64.b64decode(m.group(2))
        if len(raw) > 15 * 1024 * 1024:
            continue
        name = f"{stamp}_{re.sub(r'[^A-Za-z0-9]', '', str(cid or 'x'))[:12]}_{i + 1}.{IMG_EXT[m.group(1)]}"
        with open(os.path.join(UPLOADS, name), "wb") as f:
            f.write(raw)
        out.append("uploads/" + name)
    return out


FILE_ROOTS = ("notes", "uploads", "charts", "tmp")   # 사이트에서 열어 볼 수 있는 폴더 (답에 나온 경로를 누르면 /file 로)
TEXT_EXT = (".md", ".txt", ".csv", ".json")


def read_file(rel):
    """답에 나온 파일 경로 → (종류, 내용). 위 폴더 안의 글·이미지 파일만, 그 밖은 None"""
    rel = str(rel).replace("\\", "/").lstrip("/")
    if rel.split("/")[0] not in FILE_ROOTS:
        return None
    root = os.path.realpath(os.path.join(HERE, rel.split("/")[0]))
    f = os.path.realpath(os.path.join(HERE, rel))
    if not f.startswith(root + os.sep) or not os.path.isfile(f):
        return None
    ext = os.path.splitext(f)[1].lower()
    if ext in TEXT_EXT and os.path.getsize(f) <= 3 * 1024 * 1024:
        return "text", open(f, encoding="utf-8", errors="replace").read()
    img = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}.get(ext)
    if img and os.path.getsize(f) <= 20 * 1024 * 1024:
        return img, open(f, "rb").read()
    return None


def clean_uploads(days=30):
    try:
        for n in os.listdir(UPLOADS):
            f = os.path.join(UPLOADS, n)
            if time.time() - os.path.getmtime(f) > days * 86400:
                os.remove(f)
    except OSError:
        pass


def ensure_pkgs():
    """PDF 읽기 라이브러리(pypdf·pdfplumber)가 없으면 한 번 설치 — Claude 가 리포트·공시 PDF 를 읽을 때 씀.
    pillow<13: pdfplumber 최신판이 pillow 13 을 끌어와 streamlit 과 충돌해서 (2026-12-05)"""
    import importlib.util
    miss = [m for m in ("pypdf", "pdfplumber") if importlib.util.find_spec(m) is None]
    if not miss:
        return
    try:
        r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", *miss, "pillow<13"], capture_output=True, text=True,
                           timeout=600, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        log(f"PDF 라이브러리 설치 {miss}: 코드 {r.returncode} {r.stderr[-200:]!r}")
    except Exception as e:
        log(f"PDF 라이브러리 설치 실패: {e!r}")


def log(msg):
    """문제를 찾기 위한 기록 (이 폴더의 ask_server.log, 최근 것만)"""
    try:
        path = os.path.join(HERE, "ask_server.log")
        if os.path.exists(path) and os.path.getsize(path) > 200_000:
            os.replace(path, path + ".old")
        with open(path, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    except Exception:
        pass


_LOCK = threading.Lock()
BUSY = [0]   # 지금 처리 중인 질문 수
LAST = [time.time()]   # 마지막 요청 시각. 사이트가 열려 있으면 5분마다 /ping 이 옴
IDLE_EXIT = 12 * 60   # 12분 동안 요청이 없고 답하는 중이 아니면 꺼짐 (사이트를 닫으면 꺼지게, 2026-12-05 사용자 요청)
RUNNING = {}   # 대화(cid) → 지금 답하는 claude. 같은 대화에 새 질문이 오면 옛 것을 끔 (사이트의 '지금 보내기')


def _chat_path(cid):
    return os.path.join(CHATS, re.sub(r"[^A-Za-z0-9_-]", "", str(cid))[:64] + ".json")


def chat_load(cid):
    try:
        return json.load(open(_chat_path(cid), encoding="utf-8"))
    except Exception:
        return None


def chat_save_turn(cid, turn, session):
    with _LOCK:
        os.makedirs(CHATS, exist_ok=True)
        c = chat_load(cid) or {"id": cid, "title": turn["q"][:60], "created": turn["at"], "turns": []}
        c["turns"].append(turn)
        c["updated"], c["session"] = turn["at"], session or c.get("session")
        tmp = _chat_path(cid) + ".tmp"
        json.dump(c, open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
        os.replace(tmp, _chat_path(cid))


def chat_list():
    out = []
    for f in os.listdir(CHATS) if os.path.isdir(CHATS) else []:
        if f.endswith(".json"):
            c = chat_load(f[:-5])
            if c:
                out.append({"id": c["id"], "title": c.get("title"), "updated": c.get("updated"), "n": len(c.get("turns", []))})
    return sorted(out, key=lambda x: x.get("updated") or "", reverse=True)[:200]


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _origin_ok(self):
        o = self.headers.get("Origin", "")
        return any(o == a or o.startswith(a + ":") for a in ALLOWED)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin", ""))
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.send_header("Access-Control-Allow-Private-Network", "true")   # https 사이트 → 내 PC 접근 허용 (크롬)
        self.send_header("Vary", "Origin")

    def do_OPTIONS(self):
        LAST[0] = time.time()
        self.send_response(204 if self._origin_ok() else 403)
        if self._origin_ok():
            self._cors()
        self.end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        if self._origin_ok():
            self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        LAST[0] = time.time()
        if not self._origin_ok():
            return self._json(403, {"error": "허용되지 않은 주소"})
        if self.path.startswith("/ping"):
            return self._json(200, {"ok": True, "claude": bool(claude_cmd()), "version": VERSION})
        if self.path.startswith("/chats"):
            return self._json(200, chat_list())
        if self.path.startswith("/charts"):
            out = []
            for f in sorted(os.listdir(CHARTS), key=lambda f: -os.path.getmtime(os.path.join(CHARTS, f))) if os.path.isdir(CHARTS) else []:
                if f.endswith(".json"):
                    try:
                        c = json.load(open(os.path.join(CHARTS, f), encoding="utf-8"))
                        out.append({"id": f[:-5], "title": c.get("title"), "at": time.strftime("%Y-%m-%d %H:%M", time.localtime(os.path.getmtime(os.path.join(CHARTS, f))))})
                    except Exception:
                        pass
            return self._json(200, out[:200])
        m = re.match(r"^/chart\?id=([A-Za-z0-9_-]+)$", self.path)
        if m:
            try:
                return self._json(200, json.load(open(os.path.join(CHARTS, m.group(1) + ".json"), encoding="utf-8")))
            except Exception:
                return self._json(404, {"error": "그래프 없음"})
        if self.path.startswith("/file?"):   # 답에 나온 파일 열어 보기 (notes·uploads·charts·tmp 안만)
            from urllib.parse import parse_qs, urlparse
            r = read_file((parse_qs(urlparse(self.path).query).get("path") or [""])[0])
            if not r:
                return self._json(404, {"error": "열 수 없는 파일이에요 (notes·uploads·charts·tmp 폴더 안의 글·이미지만)"})
            if r[0] == "text":
                return self._json(200, {"text": r[1]})
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", r[0])
            self.send_header("Content-Length", str(len(r[1])))
            self.end_headers()
            self.wfile.write(r[1])
            return
        m = re.match(r"^/chat\?id=([A-Za-z0-9_-]+)$", self.path)
        if m:
            c = chat_load(m.group(1))
            return self._json(200 if c else 404, c or {"error": "없음"})
        self._json(404, {"error": "없음"})

    def do_POST(self):
        LAST[0] = time.time()
        if not self._origin_ok() or self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            return self._json(403, {"error": "허용되지 않은 요청"})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError:
            return self._json(400, {"error": "잘못된 요청"})
        if self.path == "/chat/delete":
            try:
                os.remove(_chat_path(req.get("id", "")))
            except OSError:
                pass
            return self._json(200, {"ok": True})
        if self.path == "/quit":   # 새 버전으로 바꿀 때
            threading.Thread(target=lambda: (time.sleep(0.3), os._exit(0)), daemon=True).start()
            return self._json(200, {"ok": True})
        if self.path != "/ask":
            return self._json(404, {"error": "없음"})
        q, sid, model, effort = str(req.get("q", "")).strip(), req.get("session"), req.get("model"), req.get("effort")
        cid, shown_q = req.get("cid"), str(req.get("shown") or req.get("q", "")).strip()
        try:
            files = save_images(req.get("images"), cid)
        except Exception as e:
            files = []
            log(f"이미지 저장 실패: {e!r}")
        if files:   # Claude 는 Read 도구로 이미지를 봄
            q += "\n\n[사용자가 붙인 이미지 " + str(len(files)) + "장 — Read 도구로 열어 보고 답하세요: " + ", ".join(files) + "]"
            log(f"이미지 {len(files)}장 받음")
        turn = {"q": shown_q, "at": time.strftime("%Y-%m-%d %H:%M"), "steps": [], "answer": "", "model": None, "effort": effort, "images": len(files)}
        exe = claude_cmd()
        if not q:
            return self._json(400, {"error": "질문이 비었어요"})
        if not exe:
            return self._json(500, {"error": "이 PC 에서 Claude Code(claude) 를 못 찾았어요"})
        log(f"질문 받음 (모델 {model or '기본'}, 깊이 {effort or '기본'}, 이어서 {bool(sid)})")
        cmd = [exe, "-p", "--output-format", "stream-json", "--verbose", "--allowedTools", *TOOLS]
        if sid:
            cmd += ["--resume", str(sid)]
        if model in MODELS:
            cmd += ["--model", MODELS[model]]
        if effort in EFFORTS:   # 생각하는 깊이
            cmd += ["--settings", json.dumps({"effortLevel": effort})]
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        env = conda_env()
        wlock, done, t0, nlines = threading.Lock(), threading.Event(), time.time(), [0]

        def send(b):
            with wlock:
                self.wfile.write(b + b"\n")
                self.wfile.flush()

        def beat():   # 오래 생각하는 동안에도 연결이 끊기지 않게 10초마다 신호
            while not done.wait(10):
                try:
                    send(json.dumps({"type": "ping", "sec": int(time.time() - t0)}).encode())
                except Exception:
                    return
        p = None
        BUSY[0] += 1
        try:
            log(f"실행: {os.path.basename(exe)} (도구 {len(TOOLS)}개)")
            # 질문은 표준입력으로 (명령줄로 넘기면 Windows 에서 한글·줄바꿈·따옴표가 깨질 수 있음)
            old = RUNNING.get(cid) if cid else None
            if old and old.poll() is None:
                log("같은 대화의 앞 답을 멈추고 새 질문으로 (지금 보내기)")
                try:
                    old.kill()
                    old.wait(5)
                except Exception:
                    pass
            p = subprocess.Popen(cmd, cwd=HERE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.PIPE, env=env,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if cid:
                RUNNING[cid] = p
            p.stdin.write(q.encode("utf-8"))
            p.stdin.close()
            threading.Thread(target=beat, daemon=True).start()
            for line in p.stdout:
                nlines[0] += 1
                if nlines[0] == 1:
                    log(f"첫 출력 {time.time() - t0:.0f}초: {line[:200]!r}")
                line = line.strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except ValueError:
                    ev = None
                    line = json.dumps({"type": "log", "text": line.decode("utf-8", "replace")}, ensure_ascii=False).encode()
                try:
                    if isinstance(ev, dict):
                        sid = ev.get("session_id") or sid
                        if ev.get("type") == "system" and ev.get("model"):
                            turn["model"] = ev["model"]
                        msg = ev.get("message") if ev.get("type") == "assistant" else None
                        for b in (msg.get("content") if isinstance(msg, dict) else None) or []:
                            if not isinstance(b, dict):
                                continue
                            if b.get("type") == "tool_use":
                                inp = b.get("input") if isinstance(b.get("input"), dict) else {}
                                turn["steps"].append(str(b.get("name", "")) + (" – " + str(inp.get("file_path") or inp.get("command") or "")[:80] if inp else ""))
                            elif b.get("type") == "text" and str(b.get("text", "")).strip():
                                turn["answer"] = b["text"]
                        if ev.get("type") == "result" and ev.get("result"):
                            turn["answer"] = ev["result"]
                except Exception as e:   # 기록용 해석이 실패해도 답은 계속 보냄
                    log(f"해석 실패: {e!r}")
                send(line)
            p.wait()
            done.set()
            log(f"끝: 종료코드 {p.returncode}, 출력 {nlines[0]}줄, {time.time() - t0:.0f}초, 답 {len(turn['answer'])}자")
            if p.returncode and not turn["answer"]:
                send(json.dumps({"type": "result", "is_error": True, "result": f"Claude Code 가 오류로 끝났어요 (코드 {p.returncode}). kospi 폴더의 ask_server.log 를 보여 주세요."}, ensure_ascii=False).encode())
        except Exception as e:   # 사용자가 창을 닫음(연결 끊김) 등 → 중단
            done.set()
            log(f"질문 처리 중단: {e!r} ({time.time() - t0:.0f}초, 출력 {nlines[0]}줄)")
            try:
                p and p.kill()
            except Exception:
                pass
            turn["answer"] = turn["answer"] or "(중단)"
        BUSY[0] -= 1
        if cid and RUNNING.get(cid) is p:
            RUNNING.pop(cid, None)
        if cid:
            try:
                chat_save_turn(cid, turn, sid)
            except Exception as e:
                print("대화 저장 실패:", e)


def idle_watch():
    while True:
        time.sleep(30)
        if BUSY[0] == 0 and time.time() - LAST[0] > IDLE_EXIT:
            log("사이트가 닫힌 지 12분 넘어서 꺼짐 (사이트에서 [Claude에게 묻기]를 누르면 다시 켜짐)")
            os._exit(0)


def setup_launch():
    """사이트가 kospi-ask:// 주소로 이 프로그램을 켤 수 있게 등록 (내 계정 레지스트리라 관리자 권한 불필요).
    로그인할 때마다 켜던 시작프로그램(kospi_ask.cmd)은 뺌 — 사이트를 열 때만 켜지게 (2026-12-05 사용자 요청)"""
    if os.name != "nt":
        return
    import winreg
    pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    cmd = f'"{pyw if os.path.exists(pyw) else sys.executable}" "{os.path.join(HERE, "ask_server.py")}" --from-site'
    try:
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\kospi-ask") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "URL:kospi-ask")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\kospi-ask\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, cmd)
    except OSError as e:
        log(f"kospi-ask 주소 등록 실패: {e!r}")
    st = os.path.join(os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "kospi_ask.cmd")
    if os.path.exists(st):
        try:
            os.remove(st)
            log("시작프로그램에서 뺌 (이제 사이트에서 [Claude에게 묻기]를 누를 때 켜짐)")
        except OSError as e:
            log(f"시작프로그램 빼기 실패: {e!r}")


def running():
    import urllib.request
    try:
        r = urllib.request.Request(f"http://127.0.0.1:{PORT}/ping", headers={"Origin": "http://localhost"})
        return json.load(urllib.request.urlopen(r, timeout=2)).get("version")
    except Exception:
        return None


def _stop_old():
    import urllib.request
    try:
        r = urllib.request.Request(f"http://127.0.0.1:{PORT}/quit", data=b"{}", headers={"Origin": "http://localhost", "Content-Type": "application/json"})
        urllib.request.urlopen(r, timeout=3)
        return
    except Exception:
        pass
    if os.name == "nt":
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True).stdout
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 5 and parts[1].endswith(f":{PORT}") and parts[3].upper() == "LISTENING":
                subprocess.run(["taskkill", "/PID", parts[4], "/F"], capture_output=True)


def start_background():
    """이미 켜져 있지 않으면 창 없이 따로 켬 (collect.py 가 부름). 옛 버전이 켜져 있으면 그대로 둠(재부팅 때 새 버전)"""
    v = running()
    if v and v >= VERSION or not claude_cmd():
        return False
    if v:   # 옛 버전이 켜져 있음 → 끄고 새로 (v3 부터는 /quit, 그 전은 포트 주인 프로세스를 끔)
        _stop_old()
        time.sleep(1.5)
    py = sys.executable
    pyw = os.path.join(os.path.dirname(py), "pythonw.exe")
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen([pyw if os.path.exists(pyw) else py, os.path.join(HERE, "ask_server.py")], cwd=HERE, creationflags=flags,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    return True


def self_update():
    """30분마다 저장소의 ask_server.py 를 보고, 더 새 버전이면 바꿔 끼우고 다시 켬 (kospi.bat 안 돌려도 되게). 질문 처리 중이면 다음에"""
    import urllib.request
    url = "https://raw.githubusercontent.com/ththys/finace/main/dashboard/ask_server.py"
    first = True
    while True:
        time.sleep(60 if first else 1800)
        first = False
        try:   # Claude 안내문(CLAUDE.md)도 최신으로
            g = urllib.request.urlopen(url.replace("ask_server.py", "kospi_claude.md"), timeout=20).read().decode("utf-8").replace("\r\n", "\n")
            dst = os.path.join(HERE, "CLAUDE.md")
            if g.strip() and (not os.path.exists(dst) or open(dst, encoding="utf-8").read() != g):
                open(dst, "w", encoding="utf-8").write(g)
                open(os.path.join(HERE, "kospi_claude.md"), "w", encoding="utf-8").write(g)
        except Exception as e:
            log(f"안내문 확인 실패: {e!r}")
        try:
            new = urllib.request.urlopen(url, timeout=20).read()
            m = re.search(rb"^VERSION = (\d+)", new, re.M)
            if not m or int(m.group(1)) <= VERSION or BUSY[0]:
                continue
            path = os.path.join(HERE, "ask_server.py")
            open(path + ".new", "wb").write(new)
            os.replace(path + ".new", path)
            log(f"새 버전 {m.group(1)} 로 바꿔서 다시 켬")
            subprocess.Popen([sys.executable, path, "--after-update"], cwd=HERE, creationflags=getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
            os._exit(0)
        except Exception as e:
            log(f"새 버전 확인 실패: {e!r}")


if __name__ == "__main__":
    if "--after-update" in sys.argv:   # 옛 버전이 꺼질 때까지 잠깐 기다림
        for _ in range(30):
            if not running():
                break
            time.sleep(0.5)
    if running():
        sys.exit(print("이미 켜져 있어요."))
    print(f"사이트 ↔ Claude Code 연결 대기 중: http://127.0.0.1:{PORT} (이 창을 닫으면 꺼져요)")
    threading.Thread(target=self_update, daemon=True).start()
    threading.Thread(target=ensure_pkgs, daemon=True).start()
    threading.Thread(target=clean_uploads, daemon=True).start()
    threading.Thread(target=idle_watch, daemon=True).start()
    try:
        setup_launch()
    except Exception as e:
        log(f"setup_launch 실패: {e!r}")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
