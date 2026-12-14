// Edge Function: cutout-images
// Détoure les photos produits qui n'ont pas encore leur version transparente
// (product-images/cut/{600,1000}/<chemin>.webp), une photo par appel.
// Déclenché par pg_cron toutes les 20 s (voir 013_cutout_images.sql).
// Même algorithme que scripts/cutout-images.mjs.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { initializeImageMagick, ImageMagick, MagickFormat, MagickReadSettings } from 'npm:@imagemagick/magick-wasm@0.0.46'

const BUCKET = 'product-images'
const WIDTHS = [600, 1000]
const BG_THRESHOLD = 60
const LIGHT_THRESHOLD = 232
const WASM_URL = 'https://cdn.jsdelivr.net/npm/@imagemagick/magick-wasm@0.0.46/dist/x86/magick.wasm'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const supabase = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

let magickReady: Promise<void> | null = null
const loadMagick = () => magickReady ??= (async () => {
  const res = await fetch(WASM_URL)
  if (!res.ok) throw new Error(`magick.wasm : HTTP ${res.status}`)
  await initializeImageMagick(new Uint8Array(await res.arrayBuffer()))
})()

// Seuls les pixels de fond reliés au bord deviennent transparents, la chaussure reste opaque
function cutoutPixels(data: Uint8Array, w: number, h: number) {
  const n = w * h
  const bg = new Uint8Array(n)
  const stack = new Int32Array(n)
  let sp = 0
  const isLight = (p: number) => data[p * 4 + 3] < 16 || Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) >= LIGHT_THRESHOLD
  const isDark = (p: number) => data[p * 4] + data[p * 4 + 1] + data[p * 4 + 2] <= BG_THRESHOLD
  const flood = (match: (p: number) => boolean, seeds: number[]) => {
    const seed = (p: number) => { if (!bg[p] && match(p)) { bg[p] = 1; stack[sp++] = p } }
    seeds.forEach(seed)
    while (sp > 0) {
      const p = stack[--sp]
      const x = p % w
      if (x > 0) seed(p - 1)
      if (x < w - 1) seed(p + 1)
      if (p >= w) seed(p - w)
      if (p < n - w) seed(p + w)
    }
  }
  const border: number[] = []
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x)
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1)
  flood(isLight, border)
  flood(isDark, border)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (bg[p]) { data[p * 4 + 3] = 0; continue }
      let fg = 0, total = 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          total++
          if (!bg[yy * w + xx]) fg++
        }
      }
      if (fg < total) data[p * 4 + 3] = Math.round((255 * fg) / total)
    }
  }
}

function cutout(input: Uint8Array): Uint8Array {
  let rgba!: Uint8Array, w = 0, h = 0
  ImageMagick.read(input, img => {
    w = img.width
    h = img.height
    rgba = img.getPixels(p => p.toByteArray(0, 0, w, h, 'RGBA'))!
  })
  cutoutPixels(rgba, w, h)
  let out!: Uint8Array
  ImageMagick.read(rgba, new MagickReadSettings({ format: MagickFormat.Rgba, width: w, height: h }), img => {
    img.quality = 85
    img.settings.setDefine(MagickFormat.WebP, 'alpha-quality', '90')
    img.write(MagickFormat.WebP, d => { out = d.slice() })
  })
  return out
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async () => {
  const { data: pending, error } = await supabase.rpc('pending_cutouts', { max_rows: 1 })
  if (error) return json({ ok: false, error: error.message }, 500)
  if (!pending?.length) return json({ ok: true, pending: 0 })

  const path = String(pending[0])
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  try {
    await loadMagick()
    const sizes: Record<number, number> = {}
    for (const w of WIDTHS) {
      // Supabase réduit d'abord la photo d'origine (souvent 4000 px) : le calcul reste léger
      const res = await fetch(`${supabaseUrl}/storage/v1/render/image/public/${BUCKET}/${encoded}?width=${w}&resize=contain&quality=95`)
      if (!res.ok) throw new Error(`réduction ${w}px : HTTP ${res.status}`)
      const out = cutout(new Uint8Array(await res.arrayBuffer()))
      const { error: upErr } = await supabase.storage.from(BUCKET)
        .upload(`cut/${w}/${path}.webp`, out, { contentType: 'image/webp', cacheControl: '31536000', upsert: true })
      if (upErr) throw upErr
      sizes[w] = out.length
    }
    return json({ ok: true, path, sizes })
  } catch (e) {
    const message = (e as Error)?.message ?? String(e)
    await supabase.from('cutout_failures').upsert({ path, error: message, failed_at: new Date().toISOString() })
    return json({ ok: false, path, error: message }, 500)
  }
})
