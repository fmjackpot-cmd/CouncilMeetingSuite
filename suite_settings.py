import html
import json
import os
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


SUITE_USER_AGENT = "CouncilMeetingSuite/1.5.16"
CLOUDFLARED_DOWNLOAD_URL = "https://developers.cloudflare.com/tunnel/downloads/#windows"


def find_node(storage, app_home, bundle=None):
    candidates = [storage / "runtime" / "node.exe", app_home / "runtime" / "node.exe"]
    if bundle is not None:
        candidates.append(bundle / "dashboard" / "runtime" / "node.exe")
    if program_files := os.environ.get("ProgramFiles"):
        candidates.append(Path(program_files) / "nodejs" / "node.exe")
    for path in candidates:
        if path.is_file():
            return str(path)
    return shutil.which("node")


def find_cloudflared(storage):
    if getattr(sys, "frozen", False):
        bundled = Path(sys._MEIPASS) / "cloudflared" / "cloudflared.exe"
        if bundled.is_file():
            return str(bundled)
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


def directory_settings(storage):
    path = storage / "suite-directory.json"
    saved = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    bundled = {}
    if getattr(sys, "frozen", False):
        config = Path(sys._MEIPASS) / "operator-defaults.json"
        if config.is_file():
            bundled = json.loads(config.read_text(encoding="utf-8"))
    url = saved.get("url") or os.environ.get("SUITE_DIRECTORY_URL") or bundled.get("url") or "https://meet.enylyn.stream"
    def canonical_directory(value):
        origin = value.rstrip("/")
        return "https://meet.enylyn.stream" if origin == "https://ccmsuite.pages.dev" else origin

    url = canonical_directory(url)
    key = saved.get("registrationKey") or os.environ.get("SUITE_REGISTRATION_KEY", "").strip()
    if not key and canonical_directory(bundled.get("url", "")) == url:
        key = bundled.get("registrationKey", "")
    return url, key



def render_settings(template, storage, message="", node_ready=False):
    token = storage / "tunnel-token.txt"
    token_saved = token.is_file() and token.stat().st_size > 0
    directory, registration_key = directory_settings(storage)
    values = {"__URL__": saved_url(storage), "__MESSAGE__": message,
              "__DIRECTORY_URL__": directory,
              "__REGISTRATION_MASK__": "********" if registration_key else "",
              "__NODE_STATUS__": "사용 가능" if node_ready else "설치 필요", "__REGISTRATION_STATUS__": "저장됨" if registration_key else "미등록",
              "__CLOUDFLARED_STATUS__": "설치 감지됨" if find_cloudflared(storage) else "설치 필요",
              "__CLOUDFLARED_URL__": CLOUDFLARED_DOWNLOAD_URL,
              "__TOKEN_STATUS__": "저장됨" if token_saved else "미등록",
              "__TOKEN_MASK__": "********" if token_saved else ""}
    return re.sub(r"__NODE_STATUS__|__DIRECTORY_URL__|__REGISTRATION_MASK__|__REGISTRATION_STATUS__|__URL__|__MESSAGE__|__TOKEN_STATUS__|__TOKEN_MASK__|__CLOUDFLARED_STATUS__|__CLOUDFLARED_URL__", lambda m: html.escape(values[m[0]]), template)


def save_settings(storage, fields):
    url = fields.get("url", [""])[0].strip()
    if not url and not fields.get("token", [""])[0].strip() and (storage / "managed-tunnel.txt").is_file():
        url = saved_url(storage)
    token = fields.get("token", [""])[0].strip()
    key = fields.get("key", [""])[0].strip()
    directory_config = None
    if "directory" in fields:
        current_directory, current_registration_key = directory_settings(storage)
        directory = public_origin(fields["directory"][0].strip() or current_directory)
        registration_key = fields.get("registration_key", [""])[0].strip()
        if registration_key and not re.fullmatch(r"[!-~]{1,512}", registration_key):
            raise ValueError("그룹 등록 키는 공백 없이 입력하세요.")
        directory_config = {"url": directory, "registrationKey": registration_key or (current_registration_key if directory == current_directory.rstrip("/") else "")}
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
    if directory_config is not None:
        target = storage / "suite-directory.json"
        temporary = target.with_suffix(".tmp")
        temporary.write_text(json.dumps(directory_config), encoding="utf-8")
        temporary.replace(target)
    for name, value in (("dashboard-admin-key.txt", key), ("tunnel-token.txt", token), ("tunnel-url.txt", url)):
        if value or name == "tunnel-url.txt":
            target = storage / name
            temporary = target.with_suffix(".tmp")
            temporary.write_text(value, encoding="utf-8")
            temporary.replace(target)


def provision_tunnel(storage, relay_port):
    """Register this PC once and save its dedicated connector settings."""
    endpoint, registration_key = directory_settings(storage)
    pending = storage / "managed-tunnel-registration.json"
    if pending.is_file():
        result = json.loads(pending.read_text(encoding="utf-8"))
    else:
        if not endpoint or not registration_key:
            return
        if relay_port != 8889:
            raise ValueError("자동 발급 터널은 기본 포트 8889를 사용합니다.")
        request = Request(public_origin(endpoint) + "/.netlify/functions/provision-tunnel",
                          method="POST", data=b"",
                          headers={"Authorization": "Bearer " + registration_key, "User-Agent": SUITE_USER_AGENT})

        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        with build_opener(NoRedirect).open(request, timeout=45) as response:
            result = json.loads(response.read(16384))
    url, token = result["url"], result["token"]
    if (relay_port != 8889 or not re.fullmatch(r"https://[abcdefghjkmnpqrstuvwxyz23456789]{5}\..+", url)
            or not re.fullmatch(r"[A-Za-z0-9_+=/.-]+", token)):
        raise ValueError("발급된 터널 정보를 확인할 수 없습니다.")
    if not pending.is_file():
        storage.mkdir(parents=True, exist_ok=True)
        with pending.open("x", encoding="utf-8") as output:
            json.dump(result, output)
    save_settings(storage, {"url": [url], "token": [token]})
    pending.unlink()
