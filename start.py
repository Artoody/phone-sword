"""One-click launcher: prepares .venv, finds the Wi-Fi IP, starts server.py
and opens the game in the browser.   Optional: start.py 192.168.1.50"""
import os
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = 8443
CHECK = "import aiohttp, cryptography, qrcode"


def works(python, code):
    try:
        return subprocess.run([str(python), "-c", code], capture_output=True).returncode == 0
    except OSError:
        return False


def prepare_python():
    venv = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if works(venv, CHECK):
        return str(venv)
    print("First run: installing packages, please wait...", flush=True)
    subprocess.run([sys.executable, "-m", "venv", "--clear", str(ROOT / ".venv")])
    install = [str(venv), "-m", "pip", "install", "-r", str(ROOT / "requirements.txt")]
    # offline packages shipped in wheels/ first, the internet only if that fails
    if subprocess.run(install + ["--no-index", "--find-links", str(ROOT / "wheels")]).returncode:
        print("Offline install failed, downloading from the internet...", flush=True)
        subprocess.run(install)
    if works(venv, CHECK):
        return str(venv)
    if works(sys.executable, "import aiohttp, cryptography"):
        print("Install failed; using the system Python instead.")
        return sys.executable
    sys.exit("Could not install the packages. Check the internet connection and run again.")


def wifi_ip():
    """IPv4 of a physical adapter (Wi-Fi first), so a VPN adapter is never picked."""
    if os.name != "nt":
        return None
    script = (
        "$ErrorActionPreference='SilentlyContinue';"
        "foreach($n in Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | "
        "Sort-Object {$_.PhysicalMediaType -notmatch '802.11'}){"
        "$c=Get-NetIPConfiguration -InterfaceIndex $n.ifIndex;"
        "if($c.IPv4DefaultGateway){$c.IPv4Address.IPAddress}}"
    )
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command", script],
                             capture_output=True, text=True, timeout=30).stdout.split()
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out[0] if out else None


def port_open():
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def open_game(server):
    for _ in range(60):
        if server.poll() is not None:
            return
        if port_open():
            webbrowser.open(f"https://localhost:{PORT}/")
            return
        time.sleep(0.5)


def main():
    if sys.version_info < (3, 10):
        sys.exit("Python 3.10 or newer is needed: https://www.python.org/downloads/")
    if port_open():
        sys.exit(f"Port {PORT} is busy: close the old server window first.")
    python = prepare_python()
    ip = sys.argv[1] if len(sys.argv) > 1 else wifi_ip()
    command = [python, "-u", str(ROOT / "server.py")]
    if ip:
        command += ["--lan-ip", ip]
        print(f"Wi-Fi IP: {ip}")
    else:
        print("Wi-Fi IP not detected, using the default route.")
    print("Keep this window open while playing. Press Ctrl+C to stop.")
    server = subprocess.Popen(command, cwd=ROOT)
    threading.Thread(target=open_game, args=(server,), daemon=True).start()
    try:
        sys.exit(server.wait())
    except KeyboardInterrupt:
        server.wait()


if __name__ == "__main__":
    main()
