import os
import queue
import secrets
import shutil
import subprocess
import threading
from contextlib import contextmanager
from urllib.parse import urlsplit


@contextmanager
def dashboard_server(bundle, storage, port, relay_port=8889):
    public_url = ""
    tunnel_command = None
    config = storage / "tunnel-url.txt"
    if config.is_file():
        parsed = urlsplit(config.read_text(encoding="utf-8-sig").strip())
        if (parsed.scheme != "https" or not parsed.hostname or "." not in parsed.hostname
                or parsed.netloc != parsed.hostname or parsed.path not in ("", "/")
                or parsed.query or parsed.fragment or not parsed.hostname.isascii()):
            raise ValueError("tunnel-url.txt must contain a public HTTPS hostname.")
        public_url = f"https://{parsed.hostname}"
        token_file = storage / "tunnel-token.txt"
        cloudflared = storage / "cloudflared.exe"
        executable = str(cloudflared) if cloudflared.is_file() else shutil.which("cloudflared")
        if not executable or not token_file.is_file() or not token_file.stat().st_size:
            raise RuntimeError("Tunnel setup requires cloudflared.exe and tunnel-token.txt.")
        tunnel_command = [executable, "tunnel", "run", "--token-file", str(token_file)]
    storage.mkdir(parents=True, exist_ok=True)
    key_file = storage / "dashboard-admin-key.txt"
    try:
        with key_file.open("x", encoding="utf-8") as file:
            file.write(secrets.token_urlsafe(24))
    except FileExistsError:
        pass
    log = storage / "dashboard.log"
    with log.open("a", encoding="utf-8") as errors:
        child = subprocess.Popen(
            [str(bundle / "dashboard/runtime/node.exe"), str(bundle / "dashboard-entry.mjs"),
             str(port), str(storage / "dashboard-data"), str(key_file), public_url, str(relay_port)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
            env={**os.environ, "MEETING_ADMIN_KEY": key_file.read_text(encoding="utf-8").strip()},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        ready = queue.Queue()
        reader = threading.Thread(target=lambda: ready.put(child.stdout.readline()), daemon=True)
        reader.start()
        try:
            try:
                started = ready.get(timeout=15) == b"ready\n"
            except queue.Empty:
                started = False
            if not started:
                raise RuntimeError(f"Dashboard could not start on port {port}. See {log}")
            if tunnel_command:
                with (storage / "tunnel.log").open("a", encoding="utf-8") as output:
                    tunnel = subprocess.Popen(tunnel_command, stdout=output, stderr=output,
                                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                    try:
                        yield f"http://127.0.0.1:{port}/", key_file, public_url
                    finally:
                        if tunnel.poll() is None:
                            tunnel.terminate()
                        tunnel.wait()
            else:
                yield f"http://127.0.0.1:{port}/", key_file, public_url
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            reader.join(timeout=2)
            child.stdout.close()
