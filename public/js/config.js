/* Runtime configuration for the frontend.
 *
 * Leave XPACE_API_BASE empty when the API and site share an origin:
 *   - Netlify (production): Functions handle /api/* and /uploads/* on the same site
 *   - local:  npm run dev (Netlify Dev)  or  python server.py (http://127.0.0.1:8160)
 *
 * Cross-origin mode (static frontend on another host calling the Netlify API directly): set
 *   window.XPACE_API_BASE = 'https://your-site.netlify.app';
 * and add ALLOWED_ORIGINS=https://your-frontend-host to the Netlify environment variables.
 */
window.XPACE_API_BASE = window.XPACE_API_BASE || '';
