"""Build the Windows app with its Node.js runtime."""

import json
import os
import re
import subprocess
import sys
from urllib.request import urlretrieve
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parent
PDFJS = Path("node_modules/pdfjs-dist")
EXE_VERSION = (1, 5, 23)
SUITE_EXE = re.compile(r"CouncilMeetingSuite(?:-\d+\.\d+\.\d+)?\.exe", re.IGNORECASE)


def running_suite_processes(dist):
    command = (
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        "$items = Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'CouncilMeetingSuite*.exe' }; "
        "ConvertTo-Json -InputObject @($items | Select-Object ProcessId, ParentProcessId, ExecutablePath) -Compress"
    )
    output = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
        text=True, encoding="utf-8-sig",
    )
    processes = json.loads(output)
    return {
        item["ProcessId"]: item["ParentProcessId"]
        for item in processes
        if item["ExecutablePath"]
        and Path(item["ExecutablePath"]).parent == dist
        and SUITE_EXE.fullmatch(Path(item["ExecutablePath"]).name)
    }


def stop_suite_processes(dist):
    processes = running_suite_processes(dist)
    for pid, parent in processes.items():
        if parent not in processes:
            subprocess.run(["taskkill.exe", "/PID", str(pid), "/T", "/F"], capture_output=True)
    remaining = running_suite_processes(dist)
    if remaining:
        raise SystemExit(f"CouncilMeetingSuite is still running (PID: {', '.join(map(str, remaining))}).")


def remove_previous_executables(dist, latest):
    for path in dist.iterdir():
        if path != latest and path.is_file() and SUITE_EXE.fullmatch(path.name):
            path.unlink()


def main():
    if find_spec("kiwipiepy") is None:
        raise SystemExit("Install requirements-nlp.txt before building.")
    build = ROOT / ".build"
    build.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="pyinstaller-", dir=build) as temp:
        build_executable(build, Path(temp))


def build_executable(build, temp):
    version = ".".join(map(str, EXE_VERSION))
    windows_version = (*EXE_VERSION, 0)
    version_file = temp / "CouncilCaptions-version.txt"
    version_file.write_text(
        f"""VSVersionInfo(
  ffi=FixedFileInfo(filevers={windows_version}, prodvers={windows_version},
    mask=0x3f, flags=0, OS=0x40004, fileType=1, subtype=0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('041204B0', [
      StringStruct('FileDescription', '충북도의회 생방송 AI자막'),
      StringStruct('FileVersion', '{version}'),
      StringStruct('ProductName', 'CouncilCaptions'),
      StringStruct('ProductVersion', '{version}'),
      StringStruct('OriginalFilename', 'CouncilMeetingSuite-{version}.exe')
    ])]),
    VarFileInfo([VarStruct('Translation', [1042, 1200])])
  ]
)
""",
        encoding="utf-8",
    )
    flags = [
        sys.executable, "-m", "PyInstaller", "--onefile", "--windowed",
        "--noconfirm", "--clean", "--optimize", "1", "--name", f"CouncilMeetingSuite-{version}",
        "--distpath", "dist", "--workpath", str(temp / "work"), "--specpath", str(temp),
        "--exclude-module", "kiwipiepy_model", "--copy-metadata", "kiwipiepy",
        "--hidden-import", "pystray._win32",
        "--version-file", str(version_file),
    ]
    upx_directory = os.environ.get("SUITE_BUILD_UPX_DIR", "").strip()
    if upx_directory:
        flags.extend(["--upx-dir", upx_directory])
    else:
        flags.append("--noupx")
    from suite_settings import directory_settings, find_cloudflared, public_origin
    storage = Path(os.environ["LOCALAPPDATA"]) / "CouncilMeetingSuite"
    directory, key = directory_settings(storage)
    connector = find_cloudflared(storage)
    if not connector:
        raise SystemExit("Install cloudflared on the build PC before building.")
    version_output = subprocess.check_output([connector, "--version"], text=True).split()
    connector_version = version_output[2]
    license_file = build / f"cloudflared-{connector_version}-LICENSE"
    if not license_file.is_file():
        urlretrieve(f"https://raw.githubusercontent.com/cloudflare/cloudflared/{connector_version}/LICENSE", license_file)
    flags.extend(["--add-data", f"{Path(connector).as_posix()}:cloudflared",
                  "--add-data", f"{license_file.as_posix()}:cloudflared"])
    directory = os.environ.get("SUITE_BUILD_DIRECTORY_URL", "").strip() or directory
    if not key:
        raise SystemExit("Set the operator registration key before building the operator executable.")
    defaults = temp / "operator-defaults.json"
    defaults.write_text(json.dumps({"url": public_origin(directory), "registrationKey": key}), encoding="utf-8")
    flags.extend(["--add-data", f"{defaults.as_posix()}:."])
    for module in ("scipy", "pandas", "matplotlib", "IPython", "notebook", "jupyter", "tkinter",
                   "PIL.AvifImagePlugin", "PIL._avif"):
        flags.extend(["--exclude-module", module])
    assets = [Path("web"), Path("dashboard/netlify"), Path("dashboard/netlify-deploy"), Path("dashboard/scripts"), Path("dashboard/runtime"),
              Path("dashboard-entry.mjs"), Path("managed-relay.mjs"), Path("toc-assets.mjs"), *(PDFJS / filename for filename in (
        "build/pdf.min.mjs", "build/pdf.worker.min.mjs", "cmaps",
        "standard_fonts", "wasm", "LICENSE",
    ))]
    for asset in assets:
        if not (ROOT / asset).exists():
            raise SystemExit(f"Missing build input: {asset}. Run npm ci first.")
        destination = asset if (ROOT / asset).is_dir() else asset.parent
        flags.extend(["--add-data", f"{(ROOT / asset).as_posix()}:{destination.as_posix()}"])
    build_env = {**os.environ, "PYINSTALLER_CONFIG_DIR": str(build / "cache")}
    conda_prefix = Path(sys.base_prefix)
    if (conda_prefix / "conda-meta").is_dir():
        # A venv created from Conda still needs Conda's native DLL directory.
        dll_directory = conda_prefix / "Library" / "bin"
        build_env["PATH"] = os.pathsep.join((str(dll_directory), build_env["PATH"]))
    dist = ROOT / "dist"
    if os.name == "nt":
        stop_suite_processes(dist)
    subprocess.run([*flags, "server.py"], cwd=ROOT, check=True, env=build_env)
    latest = dist / f"CouncilMeetingSuite-{version}.exe"
    if not latest.is_file() or not latest.stat().st_size:
        raise SystemExit(f"Build output missing: {latest}")
    remove_previous_executables(dist, latest)


if __name__ == "__main__":
    main()
