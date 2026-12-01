"""사이트의 [Claude에게 묻기] ↔ 이 PC 의 Claude Code 연결 (내 Pro 구독으로, 이 폴더의 CLAUDE.md·kospi.db·notes/ 를 씀)

python ask_server.py        # 보통은 컴퓨터 켤 때 자동으로 창 없이 켜짐 (collect.py 가 시작프로그램에 등록)

- 127.0.0.1:8765 에서만 받음 (이 PC 의 브라우저만). 사이트 주소에서 온 요청만 처리.
- 질문마다 `claude -p` 를 이 폴더에서 실행하고 진행 상황을 한 줄씩(JSON) 돌려줌. 같은 대화는 --resume 으로 이어감.
- Claude 가 쓸 수 있는 도구: 읽기·찾기·python 실행·notes/ 에 메모 쓰기 (CLAUDE.md 의 규칙대로).
"""
import json
import os
import shutil
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 8765
ALLOWED = ("https://ththys.github.io", "http://localhost", "http://127.0.0.1")
TOOLS = ["Read", "Glob", "Grep", "Write", "Edit", "Bash(python:*)", "Bash(python -c:*)", "Bash(sqlite3:*)"]
VERSION = 2
MODELS = {"opus": "claude-opus-5-5", "sonnet": "claude-sonnet-5-5", "haiku": "claude-haiku-5-5"}
EFFORTS = ("low", "medium", "high", "xhigh", "max")
_HELP = {}


def claude_cmd():
    exe = shutil.which("claude") or shutil.which("claude.cmd")
    if not exe:
        for p in (os.path.expandvars(r"%USERPROFILE%\.local\bin\claude.exe"), os.path.expandvars(r"%APPDATA%\npm\claude.cmd")):
            if os.path.exists(p):
                exe = p
    return exe


def has_flag(exe, flag):
    """이 PC 의 claude 가 그 옵션을 아는지 (버전마다 다름)"""
    if exe not in _HELP:
        try:
            _HELP[exe] = subprocess.run([exe, "--help"], capture_output=True, text=True, timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        except Exception:
            _HELP[exe] = ""
    return flag in _HELP[exe]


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
        if not self._origin_ok():
            return self._json(403, {"error": "허용되지 않은 주소"})
        if self.path.startswith("/ping"):
            return self._json(200, {"ok": True, "claude": bool(claude_cmd()), "version": VERSION})
        self._json(404, {"error": "없음"})

    def do_POST(self):
        if not self._origin_ok() or self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            return self._json(403, {"error": "허용되지 않은 요청"})
        if self.path != "/ask":
            return self._json(404, {"error": "없음"})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError:
            return self._json(400, {"error": "잘못된 요청"})
        q, sid, model, effort = str(req.get("q", "")).strip(), req.get("session"), req.get("model"), req.get("effort")
        exe = claude_cmd()
        if not q:
            return self._json(400, {"error": "질문이 비었어요"})
        if not exe:
            return self._json(500, {"error": "이 PC 에서 Claude Code(claude) 를 못 찾았어요"})
        cmd = [exe, "-p", q, "--output-format", "stream-json", "--verbose", "--allowedTools", *TOOLS]
        if sid:
            cmd += ["--resume", str(sid)]
        if model in MODELS:
            cmd += ["--model", MODELS[model]]
        if effort in EFFORTS:   # 생각하는 깊이
            cmd += ["--effort", effort] if has_flag(exe, "--effort") else ["--settings", json.dumps({"effortLevel": effort})]
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        env = {**os.environ, "PYTHONUTF8": "1"}
        try:
            p = subprocess.Popen(cmd, cwd=HERE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, env=env,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            for line in p.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    json.loads(line)
                except ValueError:
                    line = json.dumps({"type": "log", "text": line.decode("utf-8", "replace")}, ensure_ascii=False).encode()
                self.wfile.write(line + b"\n")
                self.wfile.flush()
            p.wait()
        except (BrokenPipeError, ConnectionResetError):   # 사용자가 창을 닫음 → 중단
            try:
                p.kill()
            except Exception:
                pass


def running():
    import urllib.request
    try:
        r = urllib.request.Request(f"http://127.0.0.1:{PORT}/ping", headers={"Origin": "http://localhost"})
        return json.load(urllib.request.urlopen(r, timeout=2)).get("version")
    except Exception:
        return None


def start_background():
    """이미 켜져 있지 않으면 창 없이 따로 켬 (collect.py 가 부름). 옛 버전이 켜져 있으면 그대로 둠(재부팅 때 새 버전)"""
    if running() or not claude_cmd():
        return False
    py = sys.executable
    pyw = os.path.join(os.path.dirname(py), "pythonw.exe")
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen([pyw if os.path.exists(pyw) else py, os.path.join(HERE, "ask_server.py")], cwd=HERE, creationflags=flags,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    return True


if __name__ == "__main__":
    if running():
        sys.exit(print("이미 켜져 있어요."))
    print(f"사이트 ↔ Claude Code 연결 대기 중: http://127.0.0.1:{PORT} (이 창을 닫으면 꺼져요)")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
