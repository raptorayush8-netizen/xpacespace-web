# xpacespace website + admin panel

Premium multi-page site (`public/`) with a hidden admin panel and a serverless backend.
The whole stack runs **free on Netlify** — static frontend + Netlify Functions + Netlify Blobs
for persistent storage. No server, database or credit card needed.

- Public site: `/`, `/about.html`, `/capabilities.html`, `/vision.html`, `/gallery.html`, `/contact.html`
- Admin panel: `/admin.html` (not linked anywhere, `noindex`, password protected)
- API: `/api/*` (Netlify Function `netlify/functions/api.mjs`)
- Uploaded images: `/uploads/*` (seed images from `public/uploads/`, new uploads from Blobs via `netlify/functions/uploads.mjs`)

## 1. Deploy free on Netlify (GitHub — recommended)

### Step 1 — Push the site to GitHub

The repository root **is** the site folder — `netlify.toml`, `package.json` and `public/` sit at
the top level, so Netlify needs no Base directory setting (replace `<your-username>` and `<repo-name>`):

```bash
cd "C:\Users\AYUSH\Documents\xpace websies\placeholder-site"
git init
git add .
git commit -m "xpacespace site"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

`node_modules/`, `.netlify/` and local runtime uploads are ignored via `.gitignore`.
Seed content (`data/site.json`) and seed images (`public/uploads/`) are committed.

> If this folder instead sits inside a larger repository (for example `repo/placeholder-site`),
> set Netlify's **Base directory** to `placeholder-site`; `netlify.toml` inside it is then picked up
> automatically.

### Step 2 — Create the Netlify site

1. Go to <https://app.netlify.com> → **Add new site → Import an existing project → GitHub**.
2. Pick the repository.
3. Build settings (Netlify reads `netlify.toml`, so most fields auto-fill):
   - **Base directory**: leave empty (only set `placeholder-site` if the site is nested inside a larger repo)
   - **Build command**: leave empty
   - **Publish directory**: `public`
4. **Environment variables** — add before deploying (or add now and redeploy):
   - `ADMIN_PASSWORD` = a strong password (this is your admin login; if omitted, the insecure default `admin123` is used)
   - Optional: key `ALLOWED_ORIGINS`, e.g. `https://your-frontend.example` (only for cross-origin API use; leave empty otherwise)
5. Click **Deploy site**. First deploy takes ~1–2 minutes (installs `@netlify/blobs`, bundles functions).

### Step 3 — Verify

- Open `https://<your-site>.netlify.app/` — banners, images and all 6 pages should load.
- Open `https://<your-site>.netlify.app/api/health` → `{"ok":true,"service":"xpacespace-site"}`.
- Open `https://<your-site>.netlify.app/admin.html` → log in with `ADMIN_PASSWORD`.
- Edit a section, upload an image, add a banner, submit the contact form on `/contact.html`
  and check it appears under **Messages** in admin.
- Reload the public site — changes should appear immediately (strong consistency).
  Trigger a redeploy on Netlify later and confirm edits/uploads/messages **survive** (they live in Blobs, not in the deploy).

### Step 4 — Custom domain (optional)

Netlify → **Domain management** → add `xpacespace.in` (or your domain) and follow the DNS steps.
HTTPS is automatic. Afterwards update `public/sitemap.xml` and `public/robots.txt` with your absolute domain.

## 2. Deploy without GitHub (Netlify CLI)

```bash
cd "C:\Users\AYUSH\Documents\xpace websies\placeholder-site"
npm install
npx netlify-cli login
npx netlify-cli deploy --prod
```

The first deploy asks to link/create a site (choose **Create & configure a new site**).
Then set the password and deploy again:

```bash
npx netlify-cli env:set ADMIN_PASSWORD "your-strong-password"
npx netlify-cli deploy --prod
```

> On Windows PowerShell, `npx` may be blocked by script policy — run these in **Command Prompt**
> (`cmd`) or prefix with `cmd /c "npx ..."`.

## 3. Local development

### Option A — Netlify Dev (same runtime as production, recommended)

```bash
npm install
npm run dev        # http://localhost:8888
```

This serves `public/`, runs the Functions and uses a **local Blobs sandbox** (nothing touches your
live Netlify data). Set `ADMIN_PASSWORD` in your shell or a local `.env` if you don't want `admin123`.

### Option B — Python local server (no Node needed)

```bash
python server.py   # http://127.0.0.1:8160
```

Uses local files under `data/` (`site.json`, `messages.json`, `uploads/`). This is only for
local preview/self-hosting; production on Netlify does **not** use `server.py`.

## 4. How data is stored

| Data | Where | Notes |
|---|---|---|
| Site content + banners | Netlify Blobs store `xpacespace`, key `site.json` | Seeded on first read from bundled `data/site.json`; later admin edits persist across deploys |
| Uploaded images | Netlify Blobs, keys `uploads/<uuid>.<ext>` | Seed images (`data/uploads/*`) are copied to `public/uploads/` and served statically via CDN |
| Contact messages | Netlify Blobs, keys `messages/<id>.json` | One blob per message, so simultaneous submissions never overwrite each other |
| Admin sessions | Signed HMAC token in `sessionStorage` | Stateless, valid 12 h; changing `ADMIN_PASSWORD` invalidates all sessions |

- **Seed content**: editing `data/site.json` in the repo only affects a *fresh* Blobs store. Once the
  site is live, edit content from the admin panel (or use Advanced JSON).
- **Banner delete / image replace** removes the old uploaded image blob from Netlify Blobs.
- **Uploads**: PNG, JPG, WebP, GIF only; validated by MIME type + magic bytes; **max 4 MB**
  (Netlify's 6 MB buffered payload limit, minus base64 overhead). Admin UI shows the same limit.
- **Messages cap**: 2000 stored messages; contact form rate-limited best-effort (10 per 5 min).
  Login is rate-limited best-effort (10 attempts per 5 min) per function instance.

## 5. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | Yes (strongly recommended) | Admin login password. Defaults to `admin123` if unset. |
| `ALLOWED_ORIGINS` | No | Comma-separated origins allowed to call `/api/*` cross-origin (blank = same-origin only). |

`NODE_VERSION=22` is set in `netlify.toml` for the Functions runtime.
For `server.py` only: `HOST`, `PORT`, `DATA_DIR`.

## 6. API reference (all under `/api/`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | – | Health check |
| GET | `/api/site` | – | Full site JSON |
| GET | `/api/banners` | – | Active banners (sorted) |
| GET | `/api/banners/all` | Token | All banners |
| GET | `/api/messages` | Token | Contact inbox (newest first) + unread count |
| POST | `/api/login` | – | `{ password }` → `{ token }` |
| POST | `/api/logout` | – | Client discards token |
| POST | `/api/contact` | – | Contact form → saves message |
| POST | `/api/upload` | Token | Raw image body → `{ url: "/uploads/..." }` |
| POST | `/api/banners` | Token | Create banner from raw image upload |
| POST | `/api/banners/<id>/image` | Token | Replace banner image |
| PATCH | `/api/banners/<id>` | Token | Update banner fields / `active` |
| POST | `/api/banners/reorder` | Token | `{ ids: [...] }` |
| DELETE | `/api/banners/<id>` | Token | Delete banner (+ uploaded image) |
| PATCH | `/api/site` | Token | Update sections, or `{ __replace_all__: true, site }` |
| PATCH | `/api/messages/<id>` | Token | Mark read/unread `{ read: true }` |
| DELETE | `/api/messages/<id>` | Token | Delete message |

Authenticated requests send `X-Admin-Token: <token>`.

## 7. Project structure

```
xpacespace-web/             repository root (= this site folder)
├─ public/                  static site (pages, CSS/JS, sections, assets, seed uploads)
│  ├─ admin.html            admin panel (noindex)
│  └─ js/config.js          optional XPACE_API_BASE override (empty for Netlify)
├─ netlify/
│  ├─ functions/api.mjs     /api/*  → site, banners, auth, uploads, messages
│  ├─ functions/uploads.mjs /uploads/* → uploaded images from Blobs (static files win)
│  └─ lib/site.mjs, api.mjs shared storage, validation and route logic
├─ data/site.json           seed content for a fresh Blobs store
├─ netlify.toml             Netlify build, functions, headers and dev config
├─ package.json             dependency: @netlify/blobs
├─ server.py                optional local Python server (not used on Netlify)
└─ run.bat                  starts server.py on Windows
```

## 8. Notes

- Do **not** share the admin URL/password publicly; admin is already unlinked from the site, blocked
  from search indexing (`noindex` meta + `X-Robots-Tag` header) and `robots.txt` disallows `/api/`.
- Netlify Blobs stores are shared across production and deploy previews of the same site — avoid
  editing content from a preview URL if you don't want it on production.
- Free tier limits (bandwidth, function invocations, Blobs storage) are generous for a small site;
  check Netlify's pricing page for current quotas.
