import { createClient } from '@supabase/supabase-js'

interface Env {
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
}

const SITE = 'https://www.bks-store.com'

const STATIC_URLS = [
  { loc: '/', priority: '1.0', changefreq: 'weekly' },
  { loc: '/catalogue', priority: '0.9', changefreq: 'daily' },
  { loc: '/marques', priority: '0.8', changefreq: 'weekly' },
  { loc: '/a-propos', priority: '0.6', changefreq: 'monthly' },
  { loc: '/contact', priority: '0.5', changefreq: 'monthly' },
  { loc: '/livraison', priority: '0.5', changefreq: 'monthly' },
  { loc: '/cgv', priority: '0.4', changefreq: 'yearly' },
]

export const onRequest: PagesFunction<Env> = async (context) => {
  const { env } = context
  const supabase = createClient(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_ANON_KEY ?? '',
  )

  const { data: products } = await supabase
    .from('products')
    .select('id, slug, updated_at')
    .eq('is_published', true)
    .order('updated_at', { ascending: false })
    .limit(2000)

  const now = new Date().toISOString().split('T')[0]

  const staticEntries = STATIC_URLS.map(u => `
  <url>
    <loc>${SITE}${u.loc}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
    <lastmod>${now}</lastmod>
  </url>`).join('')

  const productEntries = ((products ?? []) as { slug: string | null; updated_at: string | null }[])
    .filter(p => p.slug)
    .map(p => {
      const lastmod = p.updated_at ? p.updated_at.split('T')[0] : now
      return `
  <url>
    <loc>${SITE}/produit/${p.slug}</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
    <lastmod>${lastmod}</lastmod>
  </url>`
    }).join('')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  ${staticEntries}
  ${productEntries}
</urlset>`

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 's-maxage=3600, stale-while-revalidate',
    },
  })
}
