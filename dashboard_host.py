import os
import queue
import secrets
import subprocess
import threading
from contextlib import contextmanager


@contextmanager
def dashboard_server(bundle, storage, port):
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
             str(port), str(storage / "dashboard-data"), str(key_file)],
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
            yield f"http://127.0.0.1:{port}/", key_file
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            reader.join(timeout=2)
            child.stdout.close()
