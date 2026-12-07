import html
import os
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit


CLOUDFLARED_DOWNLOAD_URL = "https://developers.cloudflare.com/tunnel/downloads/#windows"


def find_cloudflared(storage):
    local = storage / "cloudflared.exe"
    if local.is_file():
        return str(local)
    on_path = shutil.which("cloudflared")
    if on_path:
        return on_path
    for variable in ("ProgramFiles", "ProgramFiles(x86)"):
        if directory := os.environ.get(variable):
            installed = Path(directory) / "cloudflared" / "cloudflared.exe"
            if installed.is_file():
                return str(installed)
    return None


def public_origin(value):
    parsed = urlsplit(value)
    hostname = parsed.hostname or ""
    if (parsed.scheme != "https" or parsed.netloc != hostname
            or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*", hostname)
            or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise ValueError("공개 주소는 https://meeting.example.com 형식이어야 합니다.")
    return "https://" + hostname


def saved_url(storage):
    path = storage / "tunnel-url.txt"
    return path.read_text(encoding="utf-8-sig").strip() if path.is_file() else ""


def render_settings(template, storage, message=""):
    token = storage / "tunnel-token.txt"
    token_saved = token.is_file() and token.stat().st_size > 0
    values = {"__URL__": saved_url(storage), "__MESSAGE__": message,
              "__CLOUDFLARED_STATUS__": "설치 감지됨" if find_cloudflared(storage) else "설치 필요",
              "__CLOUDFLARED_URL__": CLOUDFLARED_DOWNLOAD_URL,
              "__TOKEN_STATUS__": "저장됨" if token_saved else "미등록",
              "__TOKEN_MASK__": "********" if token_saved else ""}
    return re.sub(r"__URL__|__MESSAGE__|__TOKEN_STATUS__|__TOKEN_MASK__|__CLOUDFLARED_STATUS__|__CLOUDFLARED_URL__", lambda m: html.escape(values[m[0]]), template)


def save_settings(storage, fields):
    url = fields.get("url", [""])[0].strip()
    token = fields.get("token", [""])[0].strip()
    key = fields.get("key", [""])[0].strip()
    if url:
        url = public_origin(url)
    if token and not re.fullmatch(r"[A-Za-z0-9_+=/.-]+", token):
        raise ValueError("터널 토큰은 공백 없이 토큰 값만 입력하세요.")
    token_path = storage / "tunnel-token.txt"
    if url and not token and not (token_path.is_file() and token_path.stat().st_size):
        raise ValueError("외부 접속을 켜려면 Cloudflare Tunnel 토큰을 입력하세요.")
    if key and (len(key) < 6 or len(key) > 128 or key.startswith("replace_with_")
                or any(ord(char) < 32 for char in key)):
        raise ValueError("관리자 키는 제어 문자 없이 6~128자로 입력하세요.")
    storage.mkdir(parents=True, exist_ok=True)
    for name, value in (("dashboard-admin-key.txt", key), ("tunnel-token.txt", token), ("tunnel-url.txt", url)):
        if value or name == "tunnel-url.txt":
            target = storage / name
            temporary = target.with_suffix(".tmp")
            temporary.write_text(value, encoding="utf-8")
            temporary.replace(target)
