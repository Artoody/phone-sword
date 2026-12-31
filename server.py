"""Phone-sword LAN server: serves the web pages over HTTPS and relays
the phone's orientation to the game page through a WebSocket."""
import argparse
import datetime as dt
import ipaddress
import json
import socket
import ssl
import sys
import time
from pathlib import Path

from aiohttp import WSMsgType, web
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
CERT = ROOT / "certs" / "lan-cert.pem"
KEY = ROOT / "certs" / "lan-key.pem"
CA_CERT = ROOT / "certs" / "Phone Sword Local Demo.cer"
PORT = 8443

GAMES: set[web.WebSocketResponse] = set()


def lan_ip() -> str:
    """IP of the interface used for the LAN (no packet is actually sent)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def make_cert(ip: str) -> None:
    """Issue a short-lived LAN certificate and export the public trust certificate."""
    CERT.parent.mkdir(exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    issuer_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "phone-sword")])
    issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Phone Sword Local Demo")])
    now = dt.datetime.now(dt.timezone.utc)
    start = now - dt.timedelta(days=1)
    end = now + dt.timedelta(days=30)
    issuer_id = x509.SubjectKeyIdentifier.from_public_key(issuer_key.public_key())
    ca = (x509.CertificateBuilder()
          .subject_name(issuer).issuer_name(issuer)
          .public_key(issuer_key.public_key())
          .serial_number(x509.random_serial_number())
          .not_valid_before(start).not_valid_after(end)
          .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
          .add_extension(x509.KeyUsage(False, False, False, False, False,
                                       True, True, False, False), critical=True)
          .add_extension(issuer_id, critical=False)
          .sign(issuer_key, hashes.SHA256()))
    sans = [x509.DNSName("localhost"),
            x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
            x509.IPAddress(ipaddress.ip_address(ip))]
    cert = (x509.CertificateBuilder()
            .subject_name(name).issuer_name(issuer)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(start).not_valid_after(end)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_subject_key_identifier(issuer_id),
                           critical=False)
            .add_extension(x509.SubjectAlternativeName(sans), critical=False)
            .sign(issuer_key, hashes.SHA256()))
    CERT.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    KEY.write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                      serialization.PrivateFormat.PKCS8,
                                      serialization.NoEncryption()))
    CA_CERT.write_bytes(ca.public_bytes(serialization.Encoding.DER))


LOG = ROOT / "xyz.log"
last_log = 0.0


def log(text: str) -> None:
    line = f"{dt.datetime.now():%H:%M:%S} {text}"
    print(line, flush=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def log_message(data: dict) -> None:
    """Phone notes are logged as they come, sensor values twice a second."""
    global last_log
    if data.get("type") == "log":
        log(f"phone: {str(data.get('text'))[:300]}")
        return
    now = time.monotonic()
    if now - last_log < 0.5:
        return
    try:
        if data.get("type") == "pose":
            x, y, z = data["p"]
            log(f"AR  x={x:+.2f} y={y:+.2f} z={z:+.2f} (m)")
        elif data.get("type") == "ori":
            ax, ay, az = data.get("acc", (0, 0, 0))
            log(f"NO-AR (no position)  angles={data['a']:.0f},{data['b']:.0f},{data['g']:.0f}"
                f"  acc={ax:+.1f},{ay:+.1f},{az:+.1f}")
        else:
            return
    except (KeyError, TypeError, ValueError):
        return
    last_log = now


async def broadcast(message: dict) -> None:
    for ws in list(GAMES):
        try:
            await ws.send_json(message)
        except ConnectionError:
            GAMES.discard(ws)


async def ws_handler(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(heartbeat=10)
    await ws.prepare(request)
    role = request.query.get("role")
    if role == "game":
        GAMES.add(ws)
    else:
        await broadcast({"type": "phone", "connected": True})
    try:
        async for msg in ws:
            if msg.type == WSMsgType.TEXT and role == "phone":
                try:
                    data = json.loads(msg.data)
                except ValueError:
                    continue
                if isinstance(data, dict):
                    log_message(data)
                    await broadcast(data)
    finally:
        if role == "game":
            GAMES.discard(ws)
        else:
            await broadcast({"type": "phone", "connected": False})
    return ws


@web.middleware
async def no_cache(request, handler):
    response = await handler(request)
    if not response.prepared:
        response.headers["Cache-Control"] = "no-store"
    return response


def page(name: str):
    async def handler(_request):
        return web.FileResponse(STATIC / name)
    return handler


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lan-ip", type=ipaddress.IPv4Address,
                        help="Use the local Wi-Fi or Ethernet IPv4 address when a VPN is active.")
    parser.add_argument("--check-lan", action="store_true",
                        help="Serve a temporary HTTP connectivity check on the phone port.")
    args = parser.parse_args()
    ip = str(args.lan_ip) if args.lan_ip else lan_ip()
    if args.check_lan:
        if not args.lan_ip or args.lan_ip.is_loopback or args.lan_ip.is_unspecified:
            parser.error("--check-lan requires the Wi-Fi or Ethernet address via --lan-ip")

        async def check_lan(request: web.Request) -> web.Response:
            print(f"LAN check received from {request.remote}", flush=True)
            return web.Response(text="Phone Sword: LAN OK\n")

        check_app = web.Application()
        check_app.router.add_get("/", check_lan)
        web.run_app(check_app, host=ip, port=PORT)
        return

    # A new certificate is made if the laptop's IP has changed.
    marker = ROOT / "certs" / "ip.txt"
    if not (CERT.exists() and KEY.exists() and CA_CERT.exists()
            and marker.exists() and marker.read_text() == ip):
        make_cert(ip)
        marker.write_text(ip)

    LOG.write_text("", encoding="utf-8")
    app = web.Application(middlewares=[no_cache])
    app.add_routes([web.get("/", page("game.html")),
                    web.get("/phone", page("phone.html")),
                    web.get("/ws", ws_handler),
                    web.static("/static", STATIC)])
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(CERT, KEY)

    phone_url = f"https://{ip}:{PORT}/phone"
    print(f"\n  Game (laptop):  https://localhost:{PORT}/")
    print(f"  Phone:          {phone_url}\n")
    try:
        import qrcode
    except ModuleNotFoundError:
        pass
    else:
        code = qrcode.QRCode(border=2)
        code.add_data(phone_url)
        code.print_ascii(invert=True)
    sys.stdout.flush()
    hosts = list(dict.fromkeys(["127.0.0.1", ip])) if args.lan_ip else "0.0.0.0"
    web.run_app(app, host=hosts, port=PORT, ssl_context=context, print=None)


if __name__ == "__main__":
    main()
