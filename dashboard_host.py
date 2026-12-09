import json
import os
import queue
import secrets
import subprocess
import threading
import time
from contextlib import contextmanager
from suite_settings import directory_settings, find_cloudflared, provision_tunnel, public_origin, saved_url


def supervise_tunnel(command, storage, output, stopped, idle_seconds=1800):
    owners = storage / "suite-room-owners.json"
    child = None
    last_active = time.monotonic()
    try:
        while not stopped.is_set():
            try:
                active = owners.is_file() and bool(json.loads(owners.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                active = True
            now = time.monotonic()
            if active:
                last_active = now
            if now - last_active < idle_seconds:
                if child is None or child.poll() is not None:
                    try:
                        child = subprocess.Popen(command, stdout=output, stderr=output,
                                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                    except OSError:
                        child = None
            elif child is not None and child.poll() is None:
                stop_tunnel(child)
                child = None
            stopped.wait(5)
    finally:
        if child is not None and child.poll() is None:
            stop_tunnel(child)


def stop_tunnel(child):
    child.terminate()
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()

@contextmanager
def dashboard_server(bundle, storage, port, relay_port=8889, *, node, link_secret=""):
    public_url = ""
    tunnel_command = None
    managed = (storage / "managed-tunnel.txt").is_file()
    directory_url, registration_key = directory_settings(storage)
    if not saved_url(storage) and find_cloudflared(storage):
        try:
            if registration_key:
                storage.mkdir(parents=True, exist_ok=True)
                (storage / "managed-tunnel.txt").touch()
                managed = True
            if managed:
                provision_tunnel(storage, relay_port)
        except (OSError, ValueError, KeyError, TypeError) as error:
            code = getattr(error, "code", None)
            print(f"Automatic tunnel registration failed ({code or type(error).__name__}).", flush=True)
    configured_url = saved_url(storage)
    if configured_url:
        public_url = public_origin(configured_url)
        token_file = storage / "tunnel-token.txt"
        executable = find_cloudflared(storage)
        if not executable or not token_file.is_file() or not token_file.stat().st_size:
            print("Tunnel setup requires cloudflared.exe and tunnel-token.txt.", flush=True)
            public_url = ""
        else:
            tunnel_command = [executable, "tunnel", "run", "--token-file", str(token_file)]
    storage.mkdir(parents=True, exist_ok=True)
    key_file = storage / "dashboard-admin-key.txt"
    try:
        with key_file.open("x", encoding="utf-8") as file:
            file.write("000000" if managed else secrets.token_urlsafe(24))
    except FileExistsError:
        pass
    log = storage / "dashboard.log"
    with log.open("a", encoding="utf-8") as errors:
        child = subprocess.Popen(
            [node, str(bundle / "dashboard-entry.mjs"),
             str(port), str(storage / "dashboard-data"), str(key_file), public_url, str(relay_port)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
            env={**os.environ, "SUITE_LINK_SECRET": link_secret, "SUITE_DIRECTORY_URL": directory_url, "SUITE_MANAGED_RELAY": "1" if managed else "", "MEETING_ADMIN_KEY": key_file.read_text(encoding="utf-8").strip()},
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
            if tunnel_command and managed:
                with (storage / "tunnel.log").open("a", encoding="utf-8") as output:
                    stopped = threading.Event()
                    worker = threading.Thread(target=supervise_tunnel, args=(tunnel_command, storage, output, stopped))
                    worker.start()
                    try:
                        yield f"http://127.0.0.1:{port}/", key_file, public_url
                    finally:
                        stopped.set()
                        worker.join()
            elif tunnel_command:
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
