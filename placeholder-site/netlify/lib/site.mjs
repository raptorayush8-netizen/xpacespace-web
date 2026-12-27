/* Shared data, validation and storage helpers for the Netlify Functions backend.
 * Site content, contact messages and uploaded images live in Netlify Blobs (store "xpacespace").
 */
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import seedSite from "../../data/site.json" with { type: "json" };

export const STORE_NAME = "xpacespace";
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Netlify encodes binary request bodies as base64 (~30% overhead, 6 MB cap)
export const SESSION_TTL_SEC = 60 * 60 * 12;
export const MAX_MESSAGES = 2000;
export const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;

export const ALLOWED_IMAGE_TYPES = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

const SITE_FILE = "site.json";
const MESSAGE_PREFIX = "messages/";
const UPLOAD_PREFIX = "uploads/";
const ALLOWED_SECTIONS = new Set([
  "brand", "nav", "hero", "intro", "crew", "join", "about",
  "capabilities", "statement", "gallery", "contact", "footer",
]);

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepClone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

export function blobStore() {
  // Strong consistency so admin edits and new uploads are visible immediately on every request.
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

// ---------- defaults (kept in sync with server.py) ----------

export function defaultBanners() {
  return [
    { id: "banner-1", image: "/assets/gallery-1.svg", eyebrow: "xpacespace / 01", title: "Building the next\nfrontier.", subtitle: "A space for bold ideas, precise engineering, and what comes next.", cta: "Discover more", link: "/about.html", active: true, order: 0 },
    { id: "banner-2", image: "/assets/gallery-4.svg", eyebrow: "xpacespace / 02", title: "Designed with\npurpose.", subtitle: "Thoughtful work, built with clarity and intent.", cta: "Our capabilities", link: "/capabilities.html", active: true, order: 1 },
    { id: "banner-3", image: "/assets/about-visual.svg", eyebrow: "xpacespace / 03", title: "Make room for\nwhat’s next.", subtitle: "From concept to reality — we’re ready when you are.", cta: "Get in touch", link: "/contact.html", active: true, order: 2 },
  ];
}

export function defaultSite() {
  return {
    brand: { name: "xpacespace", tagline: "Finding New Horizons.", logo: "/assets/xpacespace-logo.png", email: "hello@xpacespace.in", location: "India" },
    nav: {
      links: [
        { label: "About", href: "/about.html" },
        { label: "Capabilities", href: "/capabilities.html" },
        { label: "Vision", href: "/vision.html" },
        { label: "Gallery", href: "/gallery.html" },
      ],
      ctaLabel: "Get in touch",
      ctaHref: "/contact.html",
    },
    hero: { banners: defaultBanners(), scrollLabel: "Scroll", secondaryCtaLabel: "Our work", secondaryCtaLink: "/gallery.html" },
    intro: {
      kicker: "Introduction",
      title: "Curiosity, engineered\ninto flight.",
      lead: "xpacespace is a crew of students and makers turning bold ideas into things that actually fly.",
      text: "We design, build and test our own rockets and experiments — learning fast, sharing what we discover, and pushing every project a little further than the last.",
      image: "/assets/gallery-4.svg",
      imageTag: "Finding New Horizons.",
      stats: [
        { value: "01", label: "Flagship mission" },
        { value: "100%", label: "Built in-house" },
        { value: "January", label: "Launch window" },
      ],
      buttonText: "More about us",
      buttonLink: "/about.html",
    },
    crew: {
      kicker: "Crew status",
      title: "Where we stand\nright now.",
      note: "A live snapshot of the mission, the build, and the crew behind it.",
      items: [
        { label: "Mission", value: "BUDHI X", detail: "Flagship model rocket", state: "active" },
        { label: "Phase", value: "In development", detail: "Airframe, recovery & launch systems", state: "active" },
        { label: "Launch window", value: "January", detail: "Target lift-off — weather permitting", state: "soon" },
        { label: "Crew", value: "Open roles", detail: "Always looking for curious people", state: "open" },
      ],
    },
    join: {
      kicker: "Join the crew",
      title: "Build the future\nwith us.",
      text: "We’re a crew of builders, designers and dreamers. If you’re curious, ambitious and ready to make something real, there’s a place for you here.",
      perks: ["Design", "Engineering", "Storytelling", "Curiosity"],
      buttonText: "Join the crew",
      buttonLink: "/contact.html",
      note: "No prior experience required — just bring your curiosity.",
    },
    about: {
      kicker: "About xpacespace",
      title: "Built for the\nnext frontier.",
      lead: "xpacespace is where bold ideas find room to grow.",
      text: "We bring clarity, design, and engineering together to create work that feels purposeful and ready for tomorrow. From first concept to final launch, we focus on what matters — precision, momentum, and impact.",
      image: "/assets/about-visual.svg",
      imageTag: "xpacespace",
      tagIndex: "01",
      signatureName: "xpacespace",
      signatureNote: "Beyond boundaries.",
    },
    capabilities: {
      kicker: "What we do",
      title: "Ideas, engineered\nwith intent.",
      note: "Focused capabilities built to take ambitious projects from vision to reality.",
      items: [
        { index: "01", title: "Strategy & Vision", text: "We define the direction early — turning raw ideas into clear, actionable plans." },
        { index: "02", title: "Design & Experience", text: "We craft clean, thoughtful experiences that balance beauty with purpose." },
        { index: "03", title: "Build & Launch", text: "We bring ideas to life with precision, care, and a drive to go further." },
      ],
    },
    statement: { kicker: "The mission", title: "There’s more room\nout there.", text: "The future belongs to those who dare to explore it. At xpacespace, we create the space for ideas to reach beyond the expected." },
    gallery: {
      kicker: "Gallery",
      title: "A glimpse into\nour world.",
      note: "Vision, craft, and the journey forward.",
      items: [
        { image: "/assets/gallery-1.svg", label: "Vision", size: "wide" },
        { image: "/assets/gallery-2.svg", label: "Craft", size: "normal" },
        { image: "/assets/gallery-3.svg", label: "Process", size: "normal" },
        { image: "/assets/gallery-4.svg", label: "Horizon", size: "wide" },
      ],
    },
    contact: { kicker: "Contact", title: "Let’s build\nsomething extraordinary.", lead: "Have an idea or a project in mind? Let’s make it real.", email: "hello@xpacespace.in", location: "India", buttonText: "Send message" },
    footer: { copyright: "© 2026 xpacespace. All rights reserved.", backToTopLabel: "Back to top" },
  };
}

/** Keep default keys when missing; prefer user data (same rules as server.py). */
export function mergeDefaults(defaultValue, data) {
  if (isPlainObject(defaultValue) && isPlainObject(data)) {
    const out = deepClone(defaultValue);
    for (const [key, value] of Object.entries(data)) {
      if (key in out && isPlainObject(out[key]) && isPlainObject(value)) {
        out[key] = mergeDefaults(out[key], value);
      } else {
        out[key] = deepClone(value);
      }
    }
    return out;
  }
  return deepClone(data);
}

// ---------- site + banners ----------

export async function loadSite() {
  const store = blobStore();
  let stored = null;
  try {
    stored = await store.get(SITE_FILE, { type: "json" });
  } catch (err) {
    console.error("loadSite: could not read site.json from Blobs", err);
    stored = null;
  }
  if (!isPlainObject(stored)) {
    // First run on a fresh Blobs store: seed with the content bundled in data/site.json.
    const seeded = mergeDefaults(defaultSite(), seedSite);
    try {
      await store.setJSON(SITE_FILE, seeded, { onlyIfNew: true });
    } catch (err) {
      console.error("loadSite: could not seed site.json", err);
    }
    return seeded;
  }
  return mergeDefaults(defaultSite(), stored);
}

export async function saveSite(site) {
  await blobStore().setJSON(SITE_FILE, site);
}

export async function loadBanners() {
  const site = await loadSite();
  const banners = site?.hero?.banners;
  return Array.isArray(banners) ? banners : [];
}

export async function saveBanners(banners) {
  const site = await loadSite();
  if (!isPlainObject(site.hero)) site.hero = {};
  site.hero.banners = banners;
  await saveSite(site);
}

export function sortedBanners(banners, onlyActive = false) {
  const items = [...banners].sort((a, b) => {
    const delta = Number(a?.order ?? 0) - Number(b?.order ?? 0);
    if (delta !== 0) return delta;
    return String(a?.id ?? "").localeCompare(String(b?.id ?? ""));
  });
  return onlyActive ? items.filter((b) => b?.active !== false) : items;
}

// ---------- messages (one blob per message so concurrent submissions never overwrite each other) ----------

function messageKey(id) {
  const clean = String(id ?? "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(clean)) return null;
  return `${MESSAGE_PREFIX}${clean}.json`;
}

export async function listMessages() {
  const store = blobStore();
  const { blobs } = await store.list({ prefix: MESSAGE_PREFIX });
  const entries = await Promise.all(
    blobs.map(async ({ key }) => {
      try {
        const entry = await store.get(key, { type: "json" });
        return isPlainObject(entry) ? entry : null;
      } catch (err) {
        console.error("listMessages: skipping unreadable entry", key, err);
        return null;
      }
    }),
  );
  return entries.filter(Boolean);
}

export async function countMessages() {
  const { blobs } = await blobStore().list({ prefix: MESSAGE_PREFIX });
  return blobs.length;
}

export async function getMessage(id) {
  const key = messageKey(id);
  if (!key) return null;
  try {
    const entry = await blobStore().get(key, { type: "json" });
    return isPlainObject(entry) ? entry : null;
  } catch {
    return null;
  }
}

export async function saveMessage(message) {
  const key = messageKey(message?.id);
  if (!key) throw new Error("Invalid message id");
  await blobStore().setJSON(key, message);
}

export async function deleteMessage(id) {
  const key = messageKey(id);
  if (!key) return;
  await blobStore().delete(key);
}

// ---------- uploads ----------

const MAGIC_PREFIXES = {
  ".png": [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ".jpg": [[0xff, 0xd8, 0xff]],
  ".gif": [[0x47, 0x49, 0x46, 0x38, 0x37, 0x61], [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
};

function startsWithBytes(bytes, prefix) {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function isWebP(bytes) {
  return bytes.length >= 12 && startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWithBytes(bytes.subarray(8), [0x57, 0x45, 0x42, 0x50]);
}

export function matchesImageMagic(ext, bytes) {
  if (ext === ".webp") return isWebP(bytes);
  const prefixes = MAGIC_PREFIXES[ext];
  return Boolean(prefixes) && prefixes.some((prefix) => startsWithBytes(bytes, prefix));
}

/** Validate and store an uploaded image in Blobs. Returns { url } or { error }. */
export async function saveUploadFromRequest(req) {
  const ctype = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = ALLOWED_IMAGE_TYPES[ctype];
  if (!ext) return { error: "Only PNG, JPG, WebP and GIF images are allowed" };

  const declared = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    return { error: "Image is too large (max 4 MB)" };
  }

  let raw;
  try {
    raw = new Uint8Array(await req.arrayBuffer());
  } catch {
    return { error: "Empty upload" };
  }
  if (!raw.length) return { error: "Empty upload" };
  if (raw.length > MAX_UPLOAD_BYTES) return { error: "Image is too large (max 4 MB)" };
  if (!matchesImageMagic(ext, raw)) return { error: "File content does not match its image type" };

  const filename = `${crypto.randomUUID().replaceAll("-", "")}${ext}`;
  await blobStore().set(`${UPLOAD_PREFIX}${filename}`, raw.buffer, { metadata: { contentType: ctype } });
  return { url: `/uploads/${filename}` };
}

export async function deleteUploadByUrl(url) {
  if (typeof url !== "string" || !url.startsWith("/uploads/")) return;
  const name = url.slice("/uploads/".length);
  if (!name || name.includes("/") || name.includes("\\") || name === "." || name === "..") return;
  try {
    await blobStore().delete(`${UPLOAD_PREFIX}${name}`);
  } catch (err) {
    console.error("deleteUploadByUrl: could not delete", name, err);
  }
}

// ---------- auth (stateless HMAC tokens so they work across serverless instances) ----------

export function adminPassword() {
  return process.env.ADMIN_PASSWORD || "admin123";
}

function tokenKey() {
  return crypto.createHash("sha256").update(`xpacespace-admin-token:${adminPassword()}`).digest();
}

export function passwordMatches(input) {
  const given = crypto.createHash("sha256").update(String(input ?? "")).digest();
  const expected = crypto.createHash("sha256").update(adminPassword()).digest();
  return crypto.timingSafeEqual(given, expected);
}

export function createAdminToken() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = Buffer.from(JSON.stringify({ exp }), "utf8").toString("base64url");
  const signature = crypto.createHmac("sha256", tokenKey()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyAdminToken(token) {
  if (typeof token !== "string" || !token) return false;
  const dot = token.indexOf(".");
  if (dot < 1 || dot !== token.lastIndexOf(".")) return false;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) return false;

  const expected = crypto.createHmac("sha256", tokenKey()).update(payload).digest();
  let given;
  try {
    given = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return isPlainObject(data) && Number(data.exp) > Date.now() / 1000;
  } catch {
    return false;
  }
}

export function requestIsAuthorized(req) {
  return verifyAdminToken(req.headers.get("x-admin-token") || "");
}

// ---------- site sanitising ----------

export function sanitizeText(value, maxLen = 600) {
  if (value === null || value === undefined) return "";
  return String(value).trim().slice(0, maxLen);
}

/** Allow known top-level sections; special key "__replace_all__" replaces the whole site. */
export function sanitizeSitePatch(patch) {
  const out = {};
  if (!isPlainObject(patch)) return out;
  if (patch.__replace_all__ === true && isPlainObject(patch.site)) {
    for (const key of Object.keys(patch.site)) {
      if (ALLOWED_SECTIONS.has(key)) out[key] = patch.site[key];
    }
    return out;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (ALLOWED_SECTIONS.has(key)) out[key] = value;
  }
  return out;
}
