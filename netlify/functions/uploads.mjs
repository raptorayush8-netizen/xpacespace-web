/* Netlify Function (v2): serves images uploaded from the admin panel (stored in Netlify Blobs).
 * preferStatic lets bundled seed images in public/uploads/ be served directly from the CDN.
 */
import { STORE_NAME } from "../lib/site.mjs";
import { getStore } from "@netlify/blobs";

const CONTENT_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

function notFound() {
  return new Response(JSON.stringify({ error: "Not found" }), {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const url = new URL(req.url);
  let name = "";
  try {
    name = decodeURIComponent(url.pathname.slice("/uploads/".length));
  } catch {
    return notFound();
  }
  // Only plain file names directly under /uploads/.
  if (!name || name.includes("/") || name.includes("\\") || name.startsWith(".")) return notFound();

  let entry = null;
  try {
    const store = getStore({ name: STORE_NAME, consistency: "strong" });
    entry = await store.getWithMetadata(`uploads/${name}`, { type: "arrayBuffer" });
  } catch (err) {
    console.error("uploads: could not read from Blobs", name, err);
    return new Response(JSON.stringify({ error: "Server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (!entry || !entry.data) return notFound();

  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const contentType = (entry.metadata && entry.metadata.contentType) || CONTENT_TYPES[ext] || "application/octet-stream";
  const headers = {
    "Content-Type": contentType,
    "Content-Length": String(entry.data.byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
  return new Response(req.method === "HEAD" ? null : entry.data, { status: 200, headers });
};

export const config = {
  path: "/uploads/*",
  preferStatic: true,
};
