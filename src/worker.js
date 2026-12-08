// Cloudflare Worker entry: /api/* goes to the admin save service, every
// other path is served from the static files (website, admin page, levels).
import { onRequest } from '../functions/api/[[route]].js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const route = url.pathname.slice('/api/'.length).split('/').filter(Boolean);
      return onRequest({ request, env, params: { route } });
    }
    return env.ASSETS.fetch(request);
  },
};
