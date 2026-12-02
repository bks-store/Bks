// Détoure une fois pour toutes les photos produits et les range dans Supabase Storage :
//   product-images/cut/<largeur>/<chemin d'origine>.webp
// Ne retraite pas une photo déjà faite. Usage :
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/cutout-images.mjs
import sharp from 'sharp'
import { createClient } from '@supabase/supabase-js'

const BUCKET = 'product-images'
const PREFIX = `/storage/v1/object/public/${BUCKET}/`
const WIDTHS = [600, 1000]
const BG_THRESHOLD = 60
const LIGHT_THRESHOLD = 232

const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY requis'); process.exit(1) }
const supabase = createClient(url, key)

// Même algorithme que l'ancien /api/img?bg=cut : seuls les pixels de fond reliés au bord
// deviennent transparents, la chaussure reste opaque.
async function cutout(input) {
  const { data, info } = await input.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info
  const n = w * h
  const bg = new Uint8Array(n)
  const stack = new Int32Array(n)
  let sp = 0
  const isLight = p => data[p * 4 + 3] < 16 || Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) >= LIGHT_THRESHOLD
  const isDark = p => data[p * 4] + data[p * 4 + 1] + data[p * 4 + 2] <= BG_THRESHOLD
  const flood = (match, seeds) => {
    const seed = p => { if (!bg[p] && match(p)) { bg[p] = 1; stack[sp++] = p } }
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
  const border = []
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
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).webp({ quality: 85, alphaQuality: 90 }).toBuffer()
}

async function existing(folder) {
  const names = new Set()
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: 1000, offset })
    if (error || !data?.length) break
    data.forEach(f => names.add(f.name))
    if (data.length < 1000) break
  }
  return names
}

const { data: products, error } = await supabase.from('products').select('images')
if (error) { console.error(error.message); process.exit(1) }
const paths = [...new Set(products.flatMap(p => p.images ?? [])
  .filter(u => typeof u === 'string' && u.includes(PREFIX))
  .map(u => decodeURIComponent(u.split(PREFIX)[1].split('?')[0])))]
console.log(`${paths.length} photos à vérifier`)

const cache = new Map()
const has = async target => {
  const i = target.lastIndexOf('/')
  const folder = target.slice(0, i), name = target.slice(i + 1)
  if (!cache.has(folder)) cache.set(folder, await existing(folder))
  return cache.get(folder).has(name)
}

let done = 0, skipped = 0, failed = 0
const queue = [...paths]
async function worker() {
  while (queue.length) {
    const path = queue.shift()
    try {
      const todo = []
      for (const w of WIDTHS) if (!(await has(`cut/${w}/${path}.webp`))) todo.push(w)
      if (!todo.length) { skipped++; continue }
      const { data: blob, error: dlErr } = await supabase.storage.from(BUCKET).download(path)
      if (dlErr) throw dlErr
      const buf = Buffer.from(await blob.arrayBuffer())
      for (const w of todo) {
        const out = await cutout(sharp(buf).resize({ width: w, withoutEnlargement: true }))
        const { error: upErr } = await supabase.storage.from(BUCKET)
          .upload(`cut/${w}/${path}.webp`, out, { contentType: 'image/webp', cacheControl: '31536000', upsert: true })
        if (upErr) throw upErr
      }
      done++
      if (done % 25 === 0) console.log(`… ${done} traitées`)
    } catch (e) {
      failed++
      console.error(`échec ${path}: ${e.message ?? e}`)
    }
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
console.log(`Terminé : ${done} détourées, ${skipped} déjà faites, ${failed} échecs`)
