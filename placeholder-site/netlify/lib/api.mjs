/* API handler for /api/* — mirrors the original Python backend on top of Netlify Blobs. */
import crypto from "node:crypto";
import {
  EMAIL_RE,
  MAX_MESSAGES,
  countMessages,
  createAdminToken,
  deleteMessage,
  deleteUploadByUrl,
  getMessage,
  isPlainObject,
  listMessages,
  loadBanners,
  loadSite,
  mergeDefaults,
  defaultSite,
  passwordMatches,
  requestIsAuthorized,
  sanitizeSitePatch,
  sanitizeText,
  saveBanners,
  saveMessage,
  saveSite,
  saveUploadFromRequest,
  sortedBanners,
} from "./site.mjs";

const BASE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const CONTACT_BODY_BYTES = 64 * 1024;

const LOGIN_WINDOW_MS = 300 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const CONTACT_WINDOW_MS = 300 * 1000;
const CONTACT_MAX_PER_WINDOW = 10;

// Best-effort, per-instance throttling (serverless instances are short-lived).
const loginAttempts = new Map();
const contactAttempts = new Map();

function recentAttempts(map, key, windowMs) {
  const now = Date.now();
  const items = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (items.length) map.set(key, items);
  else map.delete(key);
  return items;
}

function isLimited(map, key, windowMs, max) {
  return recentAttempts(map, key, windowMs).length >= max;
}

function recordAttempt(map, key, windowMs) {
  const items = recentAttempts(map, key, windowMs);
  items.push(Date.now());
  map.set(key, items);
}

function clientIp(req, context) {
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const raw = context?.ip
    || req.headers.get("x-nf-client-connection-ip")
    || (forwarded ? forwarded.split(",")[0].trim() : "")
    || "unknown";
  return String(raw).slice(0, 120);
}

function corsHeaders(req) {
  const origin = (req.headers.get("origin") || "").trim().replace(/\/+$/, "");
  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (!origin || !allowed.length) return {};
  if (!(allowed.includes("*") || allowed.includes(origin))) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Token, X-Eyebrow, X-Title, X-Subtitle, X-Cta, X-Link",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

async function readJsonObject(req, maxBytes = MAX_JSON_BYTES) {
  const declared = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  let text;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (Buffer.byteLength(text, "utf8") > maxBytes) return null;
  try {
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function newId() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

export async function handleApi(req, context) {
  const cors = corsHeaders(req);

  const json = (payload, status = 200) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", ...BASE_HEADERS, ...cors },
    });
  const error = (message, status = 400) => json({ error: message }, status);
  const unauthorized = () => error("Unauthorized", 401);

  const method = req.method.toUpperCase();
  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Content-Type": "text/plain", ...BASE_HEADERS, ...cors } });
  }

  const url = new URL(req.url);
  const path = url.pathname;
  if (!path.startsWith("/api/")) return error("Not found", 404);

  try {
    if (method === "GET") {
      if (path === "/api/health") {
        return json({ ok: true, service: "xpacespace-site" });
      }
      if (path === "/api/site") {
        return json({ site: await loadSite(), ok: true });
      }
      if (path === "/api/messages") {
        if (!requestIsAuthorized(req)) return unauthorized();
        const messages = await listMessages();
        messages.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
        const unread = messages.filter((m) => !m.read).length;
        return json({ messages, unread, ok: true });
      }
      if (path === "/api/banners") {
        return json({ banners: sortedBanners(await loadBanners(), true) });
      }
      if (path === "/api/banners/all") {
        if (!requestIsAuthorized(req)) return unauthorized();
        return json({ banners: sortedBanners(await loadBanners()) });
      }
      return error("Not found", 404);
    }

    if (method === "POST") {
      if (path === "/api/login") {
        const body = await readJsonObject(req);
        if (body === null) return error("Invalid request");
        const ip = clientIp(req, context);
        if (isLimited(loginAttempts, ip, LOGIN_WINDOW_MS, LOGIN_MAX_ATTEMPTS)) {
          return error("Too many login attempts. Try again later.", 429);
        }
        if (!passwordMatches(body.password)) {
          recordAttempt(loginAttempts, ip, LOGIN_WINDOW_MS);
          return error("Incorrect password", 401);
        }
        loginAttempts.delete(ip);
        return json({ token: createAdminToken(), ok: true });
      }

      if (path === "/api/logout") {
        // Tokens are stateless and short-lived; the client discards its copy.
        return json({ ok: true });
      }

      if (path === "/api/contact") {
        const body = await readJsonObject(req, CONTACT_BODY_BYTES);
        if (body === null) return error("Invalid request");
        const ip = clientIp(req, context);
        if (isLimited(contactAttempts, ip, CONTACT_WINDOW_MS, CONTACT_MAX_PER_WINDOW)) {
          return error("Too many messages. Please try again later.", 429);
        }
        const name = sanitizeText(body.name, 120);
        const email = sanitizeText(body.email, 200);
        const message = sanitizeText(body.message, 5000);
        if (!name) return error("Please enter your name");
        if (!EMAIL_RE.test(email)) return error("Please enter a valid email address");
        if (message.length < 2) return error("Please write a message");

        if ((await countMessages()) >= MAX_MESSAGES) {
          return error("Message inbox is full. Please email us directly.", 503);
        }
        const entry = {
          id: newId(),
          name,
          email,
          message,
          createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00"),
          read: false,
        };
        await saveMessage(entry);
        recordAttempt(contactAttempts, ip, CONTACT_WINDOW_MS);
        return json({ ok: true, id: entry.id }, 201);
      }

      if (path === "/api/upload") {
        if (!requestIsAuthorized(req)) return unauthorized();
        const saved = await saveUploadFromRequest(req);
        if (saved.error) return error(saved.error);
        return json({ ok: true, url: saved.url });
      }

      if (path === "/api/banners" || path === "/api/banners/upload") {
        return uploadBanner(req, null);
      }

      if (path.startsWith("/api/banners/") && path.endsWith("/image")) {
        if (!requestIsAuthorized(req)) return unauthorized();
        const bannerId = path.slice("/api/banners/".length, -"/image".length);
        return uploadBanner(req, bannerId);
      }

      if (path === "/api/banners/reorder") {
        if (!requestIsAuthorized(req)) return unauthorized();
        const body = await readJsonObject(req);
        if (body === null || !Array.isArray(body.ids)) return error("Invalid order payload");
        const ids = body.ids.map((id) => String(id));
        const banners = await loadBanners();
        const byId = new Map(banners.map((b) => [b.id, b]));
        const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
        const idSet = new Set(ids);
        const remaining = banners.filter((b) => !idSet.has(b.id));
        [...ordered, ...remaining].forEach((b, index) => { b.order = index; });
        await saveBanners(banners);
        return json({ ok: true, banners: sortedBanners(banners) });
      }

      return error("Not found", 404);
    }

    if (method === "PATCH") {
      if (path === "/api/site") {
        if (!requestIsAuthorized(req)) return unauthorized();
        const body = await readJsonObject(req, MAX_JSON_BYTES);
        if (body === null) return error("Invalid JSON");
        const patch = sanitizeSitePatch(body);
        if (!Object.keys(patch).length) return error("No valid fields to update");
        let site = await loadSite();
        if (body.__replace_all__ === true) {
          site = mergeDefaults(defaultSite(), patch);
        } else {
          for (const [key, value] of Object.entries(patch)) site[key] = value;
        }
        await saveSite(site);
        return json({ ok: true, site });
      }

      if (path.startsWith("/api/messages/")) {
        if (!requestIsAuthorized(req)) return unauthorized();
        const messageId = path.slice("/api/messages/".length);
        const body = await readJsonObject(req);
        if (body === null) return error("Invalid JSON");
        const target = await getMessage(messageId);
        if (!target) return error("Message not found", 404);
        if ("read" in body) target.read = Boolean(body.read);
        await saveMessage(target);
        return json({ ok: true, message: target });
      }

      if (path.startsWith("/api/banners/")) {
        if (!requestIsAuthorized(req)) return unauthorized();
        const bannerId = path.slice("/api/banners/".length);
        const body = await readJsonObject(req);
        if (body === null) return error("Invalid JSON");
        const banners = await loadBanners();
        const target = banners.find((b) => b.id === bannerId);
        if (!target) return error("Banner not found", 404);
        for (const [field, limit] of [
          ["eyebrow", 120], ["title", 180], ["subtitle", 500],
          ["cta", 80], ["link", 300], ["image", 500],
        ]) {
          if (field in body) target[field] = sanitizeText(body[field], limit);
        }
        if ("active" in body) target.active = Boolean(body.active);
        await saveBanners(banners);
        return json({ banner: target, ok: true });
      }

      return error("Not found", 404);
    }

    if (method === "DELETE") {
      if (path.startsWith("/api/messages/")) {
        if (!requestIsAuthorized(req)) return unauthorized();
        const messageId = path.slice("/api/messages/".length);
        const target = await getMessage(messageId);
        if (!target) return error("Message not found", 404);
        await deleteMessage(messageId);
        return json({ ok: true });
      }

      if (path.startsWith("/api/banners/")) {
        if (!requestIsAuthorized(req)) return unauthorized();
        const bannerId = path.slice("/api/banners/".length);
        const banners = await loadBanners();
        const target = banners.find((b) => b.id === bannerId);
        if (!target) return error("Banner not found", 404);
        await deleteUploadByUrl(target.image || "");
        const remaining = banners.filter((b) => b.id !== bannerId);
        [...remaining]
          .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
          .forEach((b, index) => { b.order = index; });
        await saveBanners(remaining);
        return json({ ok: true });
      }

      return error("Not found", 404);
    }

    return error("Not found", 404);
  } catch (err) {
    console.error("API error:", err);
    return error("Server error", 500);
  }

  async function uploadBanner(request, replaceId) {
    if (!requestIsAuthorized(request)) return unauthorized();
    const saved = await saveUploadFromRequest(request);
    if (saved.error) return error(saved.error);
    const imageUrl = saved.url;
    const banners = await loadBanners();

    if (replaceId !== null) {
      const target = banners.find((b) => b.id === replaceId);
      if (!target) return error("Banner not found", 404);
      await deleteUploadByUrl(target.image || "");
      target.image = imageUrl;
      await saveBanners(banners);
      return json({ banner: target, ok: true });
    }

    const banner = {
      id: newId(),
      image: imageUrl,
      eyebrow: sanitizeText(request.headers.get("x-eyebrow"), 120) || "xpacespace",
      title: sanitizeText(request.headers.get("x-title"), 180) || "New banner title",
      subtitle: sanitizeText(request.headers.get("x-subtitle"), 500),
      cta: sanitizeText(request.headers.get("x-cta"), 80) || "Discover more",
      link: sanitizeText(request.headers.get("x-link"), 300) || "#about",
      active: true,
      order: banners.length,
    };
    banners.push(banner);
    await saveBanners(banners);
    return json({ banner, ok: true }, 201);
  }
}
