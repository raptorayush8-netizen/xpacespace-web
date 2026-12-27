/* Netlify Function (v2): all /api/* requests (site data, auth, banners, uploads, contact inbox). */
import { handleApi } from "../lib/api.mjs";

export default async (req, context) => handleApi(req, context);

export const config = {
  path: "/api/*",
};
