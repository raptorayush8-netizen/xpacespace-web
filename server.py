#!/usr/bin/env python3
"""xpacespace website + admin panel.

Run:  python server.py
Open: http://127.0.0.1:8160/         (public site)
      http://127.0.0.1:8160/admin.html (admin panel)
"""

import copy
import hmac
import json
import mimetypes
import os
import re
import secrets
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
BUNDLED_DATA = ROOT / "data"


def _resolve_data_dir():
    """DATA_DIR lets a hosted deployment point storage at a persistent disk mount."""
    raw = os.environ.get("DATA_DIR", "").strip()
    if not raw:
        return BUNDLED_DATA
    path = Path(raw).expanduser()
    return path if path.is_absolute() else (ROOT / path).resolve()


DATA = _resolve_data_dir()
UPLOADS = DATA / "uploads"
SITE_FILE = DATA / "site.json"
BANNERS_FILE = DATA / "banners.json"  # legacy compat
MESSAGES_FILE = DATA / "messages.json"  # contact form inbox


def _default_host():
    # Bind publicly on common PaaS platforms that set these env vars.
    if any(os.environ.get(k) for k in ("RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME", "DYNO")):
        return "0.0.0.0"
    return "127.0.0.1"


HOST = os.environ.get("HOST", _default_host())
PORT = int(os.environ.get("PORT", "8160"))
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "admin123")
# Comma-separated origins allowed to call the API cross-origin (e.g. localhost admin -> live backend).
# Empty = same-origin only, which is all the Netlify proxy setup needs.
ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()]
MAX_UPLOAD_BYTES = 4 * 1024 * 1024
SESSION_TTL = 60 * 60 * 12
LOGIN_WINDOW_SEC = 300
LOGIN_MAX_ATTEMPTS = 10

ALLOWED_IMAGE_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
MAGIC = {
    ".png": lambda b: b.startswith(b"\x89PNG\r\n\x1a\n"),
    ".jpg": lambda b: b.startswith(b"\xff\xd8\xff"),
    ".gif": lambda b: b.startswith((b"GIF87a", b"GIF89a")),
    ".webp": lambda b: len(b) >= 12 and b[:4] == b"RIFF" and b[8:12] == b"WEBP",
}

CONTACT_WINDOW_SEC = 300
CONTACT_MAX_PER_WINDOW = 10
MAX_MESSAGES = 2000
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")

LOCK = threading.Lock()
SESSIONS = {}
LOGIN_ATTEMPTS = {}  # ip -> [timestamps]
CONTACT_ATTEMPTS = {}  # ip -> [timestamps]


def default_site():
    return {
        "brand": {"name": "xpacespace", "tagline": "Finding New Horizons.", "logo": "/assets/xpacespace-logo.png", "email": "hello@xpacespace.in", "location": "India"},
        "nav": {
            "links": [
                {"label": "About", "href": "/about.html"},
                {"label": "Capabilities", "href": "/capabilities.html"},
                {"label": "Vision", "href": "/vision.html"},
                {"label": "Gallery", "href": "/gallery.html"},
            ],
            "ctaLabel": "Get in touch",
            "ctaHref": "/contact.html",
        },
        "hero": {"banners": default_banners(), "scrollLabel": "Scroll", "secondaryCtaLabel": "Our work", "secondaryCtaLink": "/gallery.html"},
        "intro": {
            "kicker": "Introduction",
            "title": "Curiosity, engineered\ninto flight.",
            "lead": "xpacespace is a crew of students and makers turning bold ideas into things that actually fly.",
            "text": "We design, build and test our own rockets and experiments — learning fast, sharing what we discover, and pushing every project a little further than the last.",
            "image": "/assets/gallery-4.svg",
            "imageTag": "Finding New Horizons.",
            "stats": [
                {"value": "01", "label": "Flagship mission"},
                {"value": "100%", "label": "Built in-house"},
                {"value": "January", "label": "Launch window"},
            ],
            "buttonText": "More about us",
            "buttonLink": "/about.html",
        },
        "crew": {
            "kicker": "Crew status",
            "title": "Where we stand\nright now.",
            "note": "A live snapshot of the mission, the build, and the crew behind it.",
            "items": [
                {"label": "Mission", "value": "BUDHI X", "detail": "Flagship model rocket", "state": "active"},
                {"label": "Phase", "value": "In development", "detail": "Airframe, recovery & launch systems", "state": "active"},
                {"label": "Launch window", "value": "January", "detail": "Target lift-off — weather permitting", "state": "soon"},
                {"label": "Crew", "value": "Open roles", "detail": "Always looking for curious people", "state": "open"},
            ],
        },
        "join": {
            "kicker": "Join the crew",
            "title": "Build the future\nwith us.",
            "text": "We’re a crew of builders, designers and dreamers. If you’re curious, ambitious and ready to make something real, there’s a place for you here.",
            "perks": ["Design", "Engineering", "Storytelling", "Curiosity"],
            "buttonText": "Join the crew",
            "buttonLink": "/contact.html",
            "note": "No prior experience required — just bring your curiosity.",
        },
        "about": {
            "kicker": "About xpacespace",
            "title": "Built for the\nnext frontier.",
            "lead": "xpacespace is where bold ideas find room to grow.",
            "text": "We bring clarity, design, and engineering together to create work that feels purposeful and ready for tomorrow. From first concept to final launch, we focus on what matters — precision, momentum, and impact.",
            "image": "/assets/about-visual.svg",
            "imageTag": "xpacespace",
            "tagIndex": "01",
            "signatureName": "xpacespace",
            "signatureNote": "Beyond boundaries.",
        },
        "capabilities": {
            "kicker": "What we do",
            "title": "Ideas, engineered\nwith intent.",
            "note": "Focused capabilities built to take ambitious projects from vision to reality.",
            "items": [
                {"index": "01", "title": "Strategy & Vision", "text": "We define the direction early — turning raw ideas into clear, actionable plans."},
                {"index": "02", "title": "Design & Experience", "text": "We craft clean, thoughtful experiences that balance beauty with purpose."},
                {"index": "03", "title": "Build & Launch", "text": "We bring ideas to life with precision, care, and a drive to go further."},
            ],
        },
        "statement": {"kicker": "The mission", "title": "There’s more room\nout there.", "text": "The future belongs to those who dare to explore it. At xpacespace, we create the space for ideas to reach beyond the expected."},
        "gallery": {
            "kicker": "Gallery",
            "title": "A glimpse into\nour world.",
            "note": "Vision, craft, and the journey forward.",
            "items": [
                {"image": "/assets/gallery-1.svg", "label": "Vision", "size": "wide"},
                {"image": "/assets/gallery-2.svg", "label": "Craft", "size": "normal"},
                {"image": "/assets/gallery-3.svg", "label": "Process", "size": "normal"},
                {"image": "/assets/gallery-4.svg", "label": "Horizon", "size": "wide"},
            ],
        },
        "contact": {"kicker": "Contact", "title": "Let’s build\nsomething extraordinary.", "lead": "Have an idea or a project in mind? Let’s make it real.", "email": "hello@xpacespace.in", "location": "India", "buttonText": "Send message"},
        "footer": {"copyright": "© 2026 xpacespace. All rights reserved.", "backToTopLabel": "Back to top"},
    }


def default_banners():
    return [
        {"id": "banner-1", "image": "/assets/gallery-1.svg", "eyebrow": "xpacespace / 01", "title": "Building the next\nfrontier.", "subtitle": "A space for bold ideas, precise engineering, and what comes next.", "cta": "Discover more", "link": "/about.html", "active": True, "order": 0},
        {"id": "banner-2", "image": "/assets/gallery-4.svg", "eyebrow": "xpacespace / 02", "title": "Designed with\npurpose.", "subtitle": "Thoughtful work, built with clarity and intent.", "cta": "Our capabilities", "link": "/capabilities.html", "active": True, "order": 1},
        {"id": "banner-3", "image": "/assets/about-visual.svg", "eyebrow": "xpacespace / 03", "title": "Make room for\nwhat’s next.", "subtitle": "From concept to reality — we’re ready when you are.", "cta": "Get in touch", "link": "/contact.html", "active": True, "order": 2},
    ]


_SEEDED = False


def ensure_data():
    """Create storage folders; seed a fresh external DATA_DIR from the bundled data/ folder."""
    global _SEEDED
    DATA.mkdir(parents=True, exist_ok=True)
    UPLOADS.mkdir(parents=True, exist_ok=True)
    if _SEEDED:
        return
    _SEEDED = True
    try:
        if DATA.resolve() == BUNDLED_DATA.resolve() or not BUNDLED_DATA.is_dir():
            return
        for name in ("site.json", "banners.json"):
            src = BUNDLED_DATA / name
            dst = DATA / name
            if src.is_file() and not dst.exists():
                shutil.copy2(src, dst)
        src_uploads = BUNDLED_DATA / "uploads"
        if src_uploads.is_dir():
            for src in src_uploads.iterdir():
                dst = UPLOADS / src.name
                if src.is_file() and not dst.exists():
                    shutil.copy2(src, dst)
    except OSError:
        pass


def load_site():
    ensure_data()
    if SITE_FILE.exists():
        try:
            data = json.loads(SITE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return merge_defaults(default_site(), data)
        except (OSError, ValueError):
            pass
    # migrate legacy banners.json
    site = default_site()
    if BANNERS_FILE.exists():
        try:
            banners = json.loads(BANNERS_FILE.read_text(encoding="utf-8"))
            if isinstance(banners, list):
                site["hero"]["banners"] = banners
        except (OSError, ValueError):
            pass
    save_site(site)
    return site


def merge_defaults(default, data):
    """Keep default keys when missing; prefer user data."""
    if isinstance(default, dict) and isinstance(data, dict):
        out = copy.deepcopy(default)
        for k, v in data.items():
            if k in out and isinstance(out[k], dict) and isinstance(v, dict):
                out[k] = merge_defaults(out[k], v)
            else:
                out[k] = v
        return out
    return copy.deepcopy(data)


def save_site(site):
    ensure_data()
    tmp = SITE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(site, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(SITE_FILE)
    # keep legacy banners.json in sync for safety
    try:
        banners = site.get("hero", {}).get("banners", [])
        BANNERS_FILE.write_text(json.dumps(banners, indent=2, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def load_banners():
    site = load_site()
    banners = site.get("hero", {}).get("banners", [])
    return banners if isinstance(banners, list) else []


def save_banners(banners):
    site = load_site()
    site.setdefault("hero", {})["banners"] = banners
    save_site(site)


def load_messages():
    ensure_data()
    if MESSAGES_FILE.exists():
        try:
            data = json.loads(MESSAGES_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return [m for m in data if isinstance(m, dict)]
        except (OSError, ValueError):
            pass
    return []


def save_messages(messages):
    ensure_data()
    tmp = MESSAGES_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(messages, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(MESSAGES_FILE)


def contact_limited(ip):
    now = time.time()
    attempts = [t for t in CONTACT_ATTEMPTS.get(ip, []) if now - t < CONTACT_WINDOW_SEC]
    CONTACT_ATTEMPTS[ip] = attempts
    return len(attempts) >= CONTACT_MAX_PER_WINDOW


def record_contact(ip):
    now = time.time()
    attempts = [t for t in CONTACT_ATTEMPTS.get(ip, []) if now - t < CONTACT_WINDOW_SEC]
    attempts.append(now)
    CONTACT_ATTEMPTS[ip] = attempts


def sorted_banners(only_active=False):
    items = sorted(load_banners(), key=lambda b: (b.get("order", 0), b.get("id", "")))
    if only_active:
        items = [b for b in items if b.get("active", True)]
    return items


def clean_session():
    now = time.time()
    for token, expiry in list(SESSIONS.items()):
        if expiry < now:
            SESSIONS.pop(token, None)


def is_authorized(handler):
    clean_session()
    token = handler.headers.get("X-Admin-Token", "")
    return bool(token and SESSIONS.get(token, 0) > time.time())


def client_ip(handler):
    forwarded = handler.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:120]
    return (handler.client_address[0] if handler.client_address else "unknown")[:120]


def login_limited(ip):
    now = time.time()
    attempts = [t for t in LOGIN_ATTEMPTS.get(ip, []) if now - t < LOGIN_WINDOW_SEC]
    LOGIN_ATTEMPTS[ip] = attempts
    return len(attempts) >= LOGIN_MAX_ATTEMPTS


def record_login_failure(ip):
    now = time.time()
    attempts = [t for t in LOGIN_ATTEMPTS.get(ip, []) if now - t < LOGIN_WINDOW_SEC]
    attempts.append(now)
    LOGIN_ATTEMPTS[ip] = attempts


def sanitize_text(value, max_len=600):
    if value is None:
        return ""
    return str(value).strip()[:max_len]


def cors_origin(handler):
    """Return the request Origin if cross-origin access is allowed, else None."""
    origin = (handler.headers.get("Origin") or "").strip().rstrip("/")
    if not origin or not ALLOWED_ORIGINS:
        return None
    if "*" in ALLOWED_ORIGINS or origin in ALLOWED_ORIGINS:
        return origin
    return None


def sanitize_site_patch(patch):
    """Allow known top-level sections; special key '__replace_all__' replaces the whole site."""
    allowed = {"brand", "nav", "hero", "intro", "crew", "join", "about", "capabilities", "statement", "gallery", "contact", "footer"}
    if patch.get("__replace_all__") is True and isinstance(patch.get("site"), dict):
        raw = patch["site"]
        return {k: raw[k] for k in raw.keys() if k in allowed}
    out = {}
    for k, v in patch.items():
        if k in allowed:
            out[k] = v
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "XpaceSite/1.0"

    def log_message(self, fmt, *args):
        print(f"[{self.log_date_time_string()}] {fmt % args}", flush=True)

    def _headers(self, status, content_type, extra=None, cache="no-store", corp=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        if cache == "no-store":
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
        elif cache == "static":
            self.send_header("Cache-Control", "public, max-age=3600, must-revalidate")
        else:
            self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        origin = cors_origin(self)
        self.send_header("Cross-Origin-Resource-Policy", corp or ("cross-origin" if origin else "same-origin"))
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Admin-Token, X-Eyebrow, X-Title, X-Subtitle, X-Cta, X-Link")
            self.send_header("Access-Control-Max-Age", "86400")
            self.send_header("Vary", "Origin")
        for key, val in (extra or {}).items():
            self.send_header(key, val)
        self.end_headers()

    def _json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._headers(status, "application/json; charset=utf-8", {"Content-Length": str(len(body))})
        self.wfile.write(body)

    def _error(self, message, status=HTTPStatus.BAD_REQUEST):
        self._json({"error": message}, status)

    def _body_bytes(self, max_bytes=MAX_UPLOAD_BYTES + 65536):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length < 0 or length > max_bytes:
            return None
        return self.rfile.read(length)

    def _json_body(self, max_bytes=2 * 1024 * 1024):
        raw = self._body_bytes(max_bytes=max_bytes)
        if raw is None:
            return None
        try:
            obj = json.loads(raw.decode("utf-8"))
            return obj if isinstance(obj, dict) else None
        except (UnicodeDecodeError, ValueError):
            return None

    def _serve_file(self, path: Path, status=HTTPStatus.OK, corp=None):
        if not path.is_file():
            return self._error("Not found", HTTPStatus.NOT_FOUND)
        ctype, _ = mimetypes.guess_type(str(path))
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"
        data = path.read_bytes()
        name = path.name.lower()
        if name.endswith(".html") or path.suffix.lower() in {".js", ".css", ".json"}:
            cache = "no-store"
        else:
            cache = "static"
        extra = {"Content-Length": str(len(data))}
        if name == "admin.html":
            extra["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        self._headers(status, ctype, extra, cache=cache, corp=corp)
        self.wfile.write(data)

    def _safe_resolve(self, base: Path, rel: str):
        rel = unquote(rel).lstrip("/")
        target = (base / rel).resolve()
        if base.resolve() not in target.parents and target != base.resolve():
            return None
        return target

    def _save_upload(self):
        ctype = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
        ext = ALLOWED_IMAGE_TYPES.get(ctype)
        if not ext:
            return None, "Only PNG, JPG, WebP and GIF images are allowed"
        raw = self._body_bytes()
        if not raw:
            return None, "Empty upload"
        if len(raw) > MAX_UPLOAD_BYTES:
            return None, "Image is too large (max 4 MB)"
        if not MAGIC[ext](raw):
            return None, "File content does not match its image type"
        ensure_data()
        filename = f"{uuid.uuid4().hex}{ext}"
        dest = UPLOADS / filename
        dest.write_bytes(raw)
        return f"/uploads/{filename}", None

    def do_OPTIONS(self):
        self._headers(HTTPStatus.NO_CONTENT, "text/plain")

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            return self._json({"ok": True, "service": "xpacespace-site"})
        if path == "/api/site":
            return self._json({"site": load_site(), "ok": True})
        if path == "/api/messages":
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            messages = load_messages()
            messages.sort(key=lambda m: m.get("createdAt", ""), reverse=True)
            unread = sum(1 for m in messages if not m.get("read"))
            return self._json({"messages": messages, "unread": unread, "ok": True})
        if path == "/api/banners":
            return self._json({"banners": sorted_banners(only_active=True)})
        if path == "/api/banners/all":
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            return self._json({"banners": sorted_banners()})
        if path.startswith("/uploads/"):
            name = os.path.basename(unquote(path[len("/uploads/"):]))
            target = self._safe_resolve(UPLOADS, name)
            if target is None:
                return self._error("Forbidden", HTTPStatus.FORBIDDEN)
            if not target.is_file():
                # Seed uploads bundled with the repo live in public/uploads/ (Netlify static files).
                fallback = self._safe_resolve(PUBLIC / "uploads", name)
                if fallback is not None and fallback.is_file():
                    target = fallback
            return self._serve_file(target, corp="cross-origin")

        rel = "index.html" if path == "/" else path.lstrip("/")
        if path.endswith("/"):
            rel = path.lstrip("/") + "index.html"
        target = self._safe_resolve(PUBLIC, rel)
        if target is None:
            return self._error("Forbidden", HTTPStatus.FORBIDDEN)
        if not target.is_file():
            if path.startswith("/api/"):
                return self._error("Not found", HTTPStatus.NOT_FOUND)
            not_found = PUBLIC / "404.html"
            if not_found.is_file():
                return self._serve_file(not_found, status=HTTPStatus.NOT_FOUND)
            return self._error("Not found", HTTPStatus.NOT_FOUND)
        return self._serve_file(target)

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/login":
            body = self._json_body()
            if body is None:
                return self._error("Invalid request")
            ip = client_ip(self)
            with LOCK:
                limited = login_limited(ip)
            if limited:
                return self._error("Too many login attempts. Try again later.", HTTPStatus.TOO_MANY_REQUESTS)
            password = str(body.get("password", ""))
            if not hmac.compare_digest(password, ADMIN_PASSWORD):
                with LOCK:
                    record_login_failure(ip)
                return self._error("Incorrect password", HTTPStatus.UNAUTHORIZED)
            token = secrets.token_urlsafe(32)
            with LOCK:
                LOGIN_ATTEMPTS.pop(ip, None)
                SESSIONS[token] = time.time() + SESSION_TTL
            return self._json({"token": token, "ok": True})

        if path == "/api/logout":
            token = self.headers.get("X-Admin-Token", "")
            with LOCK:
                SESSIONS.pop(token, None)
            return self._json({"ok": True})

        if path == "/api/contact":
            body = self._json_body(max_bytes=64 * 1024)
            if body is None:
                return self._error("Invalid request")
            ip = client_ip(self)
            with LOCK:
                if contact_limited(ip):
                    return self._error("Too many messages. Please try again later.", HTTPStatus.TOO_MANY_REQUESTS)
            name = sanitize_text(body.get("name"), 120)
            email = sanitize_text(body.get("email"), 200)
            message = sanitize_text(body.get("message"), 5000)
            if not name:
                return self._error("Please enter your name")
            if not EMAIL_RE.match(email):
                return self._error("Please enter a valid email address")
            if len(message) < 2:
                return self._error("Please write a message")
            entry = {
                "id": uuid.uuid4().hex[:12],
                "name": name,
                "email": email,
                "message": message,
                "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "read": False,
            }
            with LOCK:
                messages = load_messages()
                if len(messages) >= MAX_MESSAGES:
                    return self._error("Message inbox is full. Please email us directly.", HTTPStatus.SERVICE_UNAVAILABLE)
                messages.append(entry)
                save_messages(messages)
                record_contact(ip)
            return self._json({"ok": True, "id": entry["id"]}, HTTPStatus.CREATED)

        if path == "/api/upload":
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            url, err = self._save_upload()
            if err:
                return self._error(err)
            return self._json({"ok": True, "url": url})

        if path in ("/api/banners", "/api/banners/upload"):
            return self._upload_banner(replace_id=None)

        if path.startswith("/api/banners/") and path.endswith("/image"):
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            bid = path[len("/api/banners/"):-len("/image")]
            return self._upload_banner(replace_id=bid)

        if path == "/api/banners/reorder":
            return self._reorder()

        return self._error("Not found", HTTPStatus.NOT_FOUND)

    def do_PATCH(self):
        path = urlparse(self.path).path
        if path == "/api/site":
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            body = self._json_body(max_bytes=2 * 1024 * 1024)
            if body is None:
                return self._error("Invalid JSON")
            patch = sanitize_site_patch(body)
            if not patch:
                return self._error("No valid fields to update")
            with LOCK:
                site = load_site()
                if body.get("__replace_all__") is True:
                    site = merge_defaults(default_site(), patch)
                else:
                    for key, value in patch.items():
                        site[key] = value
                save_site(site)
            return self._json({"ok": True, "site": site})

        if path.startswith("/api/messages/"):
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            mid = path[len("/api/messages/"):]
            body = self._json_body()
            if body is None:
                return self._error("Invalid JSON")
            with LOCK:
                messages = load_messages()
                target = next((m for m in messages if m.get("id") == mid), None)
                if target is None:
                    return self._error("Message not found", HTTPStatus.NOT_FOUND)
                if "read" in body:
                    target["read"] = bool(body["read"])
                save_messages(messages)
            return self._json({"ok": True, "message": target})

        if not path.startswith("/api/banners/"):
            return self._error("Not found", HTTPStatus.NOT_FOUND)
        if not is_authorized(self):
            return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
        bid = path[len("/api/banners/"):]
        body = self._json_body()
        if body is None:
            return self._error("Invalid JSON")
        with LOCK:
            banners = load_banners()
            target = next((b for b in banners if b.get("id") == bid), None)
            if target is None:
                return self._error("Banner not found", HTTPStatus.NOT_FOUND)
            for field, limit in (("eyebrow", 120), ("title", 180), ("subtitle", 500), ("cta", 80), ("link", 300), ("image", 500)):
                if field in body:
                    target[field] = sanitize_text(body[field], limit)
            if "active" in body:
                target["active"] = bool(body["active"])
            save_banners(banners)
        return self._json({"banner": target, "ok": True})

    def do_DELETE(self):
        path = urlparse(self.path).path
        if path.startswith("/api/messages/"):
            if not is_authorized(self):
                return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
            mid = path[len("/api/messages/"):]
            with LOCK:
                messages = load_messages()
                remaining = [m for m in messages if m.get("id") != mid]
                if len(remaining) == len(messages):
                    return self._error("Message not found", HTTPStatus.NOT_FOUND)
                save_messages(remaining)
            return self._json({"ok": True})
        if not path.startswith("/api/banners/"):
            return self._error("Not found", HTTPStatus.NOT_FOUND)
        if not is_authorized(self):
            return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
        bid = path[len("/api/banners/"):]
        with LOCK:
            banners = load_banners()
            target = next((b for b in banners if b.get("id") == bid), None)
            if target is None:
                return self._error("Banner not found", HTTPStatus.NOT_FOUND)
            image = target.get("image", "")
            if image.startswith("/uploads/"):
                fname = os.path.basename(image)
                fpath = self._safe_resolve(UPLOADS, fname)
                if fpath and fpath.is_file():
                    try:
                        fpath.unlink()
                    except OSError:
                        pass
            banners = [b for b in banners if b.get("id") != bid]
            for idx, b in enumerate(sorted(banners, key=lambda x: x.get("order", 0))):
                b["order"] = idx
            save_banners(banners)
        return self._json({"ok": True})

    def _upload_banner(self, replace_id):
        if not is_authorized(self):
            return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
        url, err = self._save_upload()
        if err:
            return self._error(err)
        with LOCK:
            banners = load_banners()
            if replace_id is not None:
                target = next((b for b in banners if b.get("id") == replace_id), None)
                if target is None:
                    return self._error("Banner not found", HTTPStatus.NOT_FOUND)
                old = target.get("image", "")
                if old.startswith("/uploads/"):
                    old_path = self._safe_resolve(UPLOADS, os.path.basename(old))
                    if old_path and old_path.is_file():
                        old_path.unlink(missing_ok=True)
                target["image"] = url
                save_banners(banners)
                return self._json({"banner": target, "ok": True})

            banner = {
                "id": uuid.uuid4().hex[:12],
                "image": url,
                "eyebrow": sanitize_text(self.headers.get("X-Eyebrow"), 120) or "xpacespace",
                "title": sanitize_text(self.headers.get("X-Title"), 180) or "New banner title",
                "subtitle": sanitize_text(self.headers.get("X-Subtitle"), 500),
                "cta": sanitize_text(self.headers.get("X-Cta"), 80) or "Discover more",
                "link": sanitize_text(self.headers.get("X-Link"), 300) or "#about",
                "active": True,
                "order": len(banners),
            }
            banners.append(banner)
            save_banners(banners)
        return self._json({"banner": banner, "ok": True}, HTTPStatus.CREATED)

    def _reorder(self):
        if not is_authorized(self):
            return self._error("Unauthorized", HTTPStatus.UNAUTHORIZED)
        body = self._json_body()
        if body is None or not isinstance(body.get("ids"), list):
            return self._error("Invalid order payload")
        ids = [str(x) for x in body["ids"]]
        with LOCK:
            banners = load_banners()
            by_id = {b.get("id"): b for b in banners}
            ordered = [by_id[i] for i in ids if i in by_id]
            remaining = [b for b in banners if b.get("id") not in set(ids)]
            for idx, b in enumerate(ordered + remaining):
                b["order"] = idx
            save_banners(banners)
        return self._json({"ok": True, "banners": sorted_banners()})


def main():
    load_site()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"xpacespace site    : http://{HOST}:{PORT}/", flush=True)
    print(f"Admin panel        : http://{HOST}:{PORT}/admin.html", flush=True)
    if DATA != BUNDLED_DATA:
        print(f"Data directory     : {DATA}", flush=True)
    if ALLOWED_ORIGINS:
        print(f"Allowed origins    : {', '.join(ALLOWED_ORIGINS)}", flush=True)
    if ADMIN_PASSWORD == "admin123":
        print("WARNING            : Using default admin password. Set ADMIN_PASSWORD before production use.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
