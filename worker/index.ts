import { onRequest as currency } from '../functions/api/currency'
import { onRequest as feed } from '../functions/api/feed'
import { onRequest as sitemap } from '../functions/api/sitemap'

interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> }
  VITE_SUPABASE_URL: string
  VITE_SUPABASE_ANON_KEY: string
}

const routes: Record<string, (ctx: any) => Promise<Response> | Response> = {
  '/api/currency': currency,
  '/api/feed': feed,
  '/api/sitemap': sitemap,
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const handler = routes[new URL(request.url).pathname]
    if (handler) return handler({ request, env })
    return env.ASSETS.fetch(request)
  },
}
