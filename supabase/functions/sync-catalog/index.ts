import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const GS_API_BASE = 'https://www.goldensneakers.net/api'
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
// Majoration 65% TVA incluse : PV TTC = PA * 1.65
const MARKUP = 1.65
// Max images à télécharger par sync (séquentiel pour éviter les crashes mémoire)
const MAX_IMG_DOWNLOAD = 20

// Prix en X9,99, sauf 149,99 → 150,00 pour atteindre le seuil de livraison offerte (150 €)
const FREE_SHIPPING_PRICE = 150
const roundTo999 = (p: number) => Math.ceil((p + 0.01) / 10) * 10 - 0.01
const toShopPrice = (p: number) => {
  const r = Math.round(roundTo999(p) * 100) / 100
  return r === FREE_SHIPPING_PRICE - 0.01 ? FREE_SHIPPING_PRICE : r
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  try {
    const url = new URL(req.url)
    const forceReimport = url.searchParams.get('force_reimport') === 'true'

    const gsToken = Deno.env.get('GOLDEN_SNEAKERS_TOKEN')
    if (!gsToken) throw new Error('GOLDEN_SNEAKERS_TOKEN manquant dans les secrets Supabase')

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const supabase = createClient(
      supabaseUrl,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    // 1. Catalogue GS
    const gsRes = await fetch(`${GS_API_BASE}/assortment/`, {
      headers: { Authorization: `Bearer ${gsToken}` },
    })
    if (!gsRes.ok) {
      const body = await gsRes.text()
      throw new Error(`Golden Sneakers API ${gsRes.status}: ${body}`)
    }
    const catalog: GsProduct[] = await gsRes.json()
    const now = new Date().toISOString()

    // 2. Upsert produits — sans écraser images ni is_published pour les existants
    // On sépare : insert nouveaux (avec images GS) / update existants (prix + stock seulement)
    const gsImageMap: Record<string, string[]> = {}
    const productsPayload = catalog.map((item) => {
      const minBuy = Math.min(...item.sizes.map((s) => s.offer_price))
      // Ne garder que les URLs absolues (ignorer les chemins relatifs /images/.../main/)
      const validUrl = (u: string | undefined | null) => typeof u === 'string' && u.startsWith('http')
      const gsImages = validUrl(item.image_full_url)
        ? [item.image_full_url, ...(item.additional_images ?? []).filter(validUrl).slice(0, 3)]
        : []
      gsImageMap[item.sku] = gsImages
      return {
        sku: item.sku,
        gs_product_id: item.id,
        name: item.name,
        brand: item.brand_name,
        category: 'sneakers',
        stock_type: 'dropshipping',
        price_sale: toShopPrice(minBuy * MARKUP),
        price_buy: minBuy,
        last_sync_at: now,
        sync_status: 'synced',
      }
    })

    const { data: upsertedProducts, error: prodErr } = await supabase
      .from('products')
      .upsert(productsPayload, { onConflict: 'sku', ignoreDuplicates: false })
      .select('id, sku, images')

    // Pour les produits sans images encore, initialiser avec l'URL GS
    const noImg = (upsertedProducts ?? []).filter(p => !p.images?.length)
    if (noImg.length > 0) {
      await Promise.all(noImg.map(p =>
        supabase.from('products')
          .update({ images: gsImageMap[p.sku] ?? [] })
          .eq('id', p.id)
      ))
      // Mettre à jour le tableau local pour que l'étape 5 détecte correctement
      for (const p of noImg) {
        p.images = gsImageMap[p.sku] ?? []
      }
    }

    if (prodErr) throw new Error(`Upsert produits: ${prodErr.message}`)

    // 3. SKU → UUID
    const skuToId: Record<string, string> = {}
    for (const p of upsertedProducts ?? []) skuToId[p.sku] = p.id

    // 4. Tailles
    const sizesPayload: Record<string, unknown>[] = []
    for (const item of catalog) {
      const productId = skuToId[item.sku]
      if (!productId) continue
      for (const size of item.sizes) {
        sizesPayload.push({
          product_id: productId,
          gs_size_id: size.id,
          size: size.size_eu ?? size.size_us,
          size_eu: size.size_eu,
          size_us: size.size_us,
          stock_qty: size.available_quantity,
          price_buy: size.offer_price,
          barcode: size.barcode,
        })
      }
    }

    // Une ligne par taille GS et par (produit, pointure) : les deux sont uniques en base
    const gsIdsSeen = new Set<number>()
    const keysSeen = new Set<string>()
    const dedupedSizes = sizesPayload.filter(s => {
      const key = `${s.product_id}:${s.size}`
      const gsId = s.gs_size_id as number
      if (gsIdsSeen.has(gsId) || keysSeen.has(key)) return false
      gsIdsSeen.add(gsId)
      keysSeen.add(key)
      return true
    })

    type SizeRow = { id: string; product_id: string; size: string; gs_size_id: number | null; stock_qty: number }
    const existingSizes: SizeRow[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('product_sizes')
        .select('id, product_id, size, gs_size_id, stock_qty')
        .order('id')
        .range(from, from + 999)
      if (error) throw new Error(`Lecture tailles: ${error.message}`)
      existingSizes.push(...(data ?? []))
      if (!data || data.length < 1000) break
    }

    // GS peut renommer une pointure ou changer son identifiant : l'ancienne ligne qui occupe
    // la même (produit, pointure) sous un autre identifiant laisse la place
    const wantedGsId = new Map(dedupedSizes.map(s => [`${s.product_id}:${s.size}`, s.gs_size_id as number]))
    const conflicting = existingSizes
      .filter(r => { const g = wantedGsId.get(`${r.product_id}:${r.size}`); return g !== undefined && g !== r.gs_size_id })
      .map(r => r.id)
    for (let i = 0; i < conflicting.length; i += 200) {
      const { error } = await supabase.from('product_sizes').delete().in('id', conflicting.slice(i, i + 200))
      if (error) throw new Error(`Nettoyage tailles: ${error.message}`)
    }

    for (let i = 0; i < dedupedSizes.length; i += 500) {
      const { error: sizeErr } = await supabase
        .from('product_sizes')
        .upsert(dedupedSizes.slice(i, i + 500), { onConflict: 'gs_size_id', ignoreDuplicates: false })
      if (sizeErr) throw new Error(`Upsert tailles: ${sizeErr.message}`)
    }

    // Tailles que GS ne propose plus : stock à zéro pour ne jamais vendre sans stock fournisseur
    const syncedProductIds = new Set(Object.values(skuToId))
    const removedConflicts = new Set(conflicting)
    const staleSizes = existingSizes
      .filter(r => r.gs_size_id !== null && r.stock_qty > 0 && syncedProductIds.has(r.product_id)
        && !gsIdsSeen.has(r.gs_size_id) && !removedConflicts.has(r.id))
      .map(r => r.id)
    for (let i = 0; i < staleSizes.length; i += 200) {
      const { error } = await supabase.from('product_sizes').update({ stock_qty: 0 }).in('id', staleSizes.slice(i, i + 200))
      if (error) throw new Error(`Tailles épuisées: ${error.message}`)
    }

    // 5. Télécharger les images GS → Supabase Storage
    // On interroge directement la DB pour trouver TOUS les produits avec URLs GS ou sans image
    const storageBase = `${supabaseUrl}/storage/v1/object/public/product-images`

    // Récupérer tous les produits GS (avec sku) pour trouver ceux sans Storage URL
    const { data: allGsProducts } = await supabase
      .from('products')
      .select('id, sku, images, is_published')
      .not('sku', 'is', null)

    // Nettoyer les chemins relatifs cassés (/images/{sku}/main/) → vider pour reprendre depuis GS
    const brokenPaths = (allGsProducts ?? []).filter((p: { images: string[] }) =>
      p.images?.[0]?.startsWith('/images/')
    )
    if (brokenPaths.length > 0) {
      await Promise.all(brokenPaths.map((p: { id: string }) =>
        supabase.from('products').update({ images: [] }).eq('id', p.id)
      ))
      // Mettre à jour en mémoire
      for (const p of brokenPaths as Array<{ images: string[] }>) p.images = []
    }

    const catalogBySkuUrl = new Map(catalog.map((c: GsProduct) => [c.sku, c.image_full_url]))

    const withoutStorage = (allGsProducts ?? []).filter((p: { sku: string; images: string[] }) => {
      const img = p.images?.[0] ?? ''
      if (!forceReimport && img.includes('supabase.co')) return false  // déjà en Storage
      // Trouver une source d'image valide : URL existante OU catalogue GS
      const hasValidExisting = img.startsWith('http')
      const catalogUrl = catalogBySkuUrl.get(p.sku) ?? ''
      const hasValidCatalog = catalogUrl.startsWith('http')
      // Si aucune source valide → exclure (produit sans image, on ne peut rien faire)
      return hasValidExisting || hasValidCatalog
    })

    // Publiés en premier
    const totalNeedsImg = withoutStorage.length
    const sortedForImg = [...withoutStorage].sort((a: { is_published: boolean }, b: { is_published: boolean }) =>
      Number(b.is_published) - Number(a.is_published)
    )
    const needsImg = sortedForImg.slice(0, MAX_IMG_DOWNLOAD)

    let imagesDownloaded = 0

    const errors: string[] = []

    const validUrl = (u: string | undefined | null) => typeof u === 'string' && u.startsWith('http')

    // Téléchargement séquentiel pour éviter les crashes mémoire (images ~3MB chacune)
    for (const product of needsImg as Array<{ id: string; sku: string; images: string[] }>) {
      const item = catalog.find(c => c.sku === product.sku)

      // URL à télécharger : depuis le catalogue GS, ou depuis l'URL déjà en DB (produit discontinué)
      const imageUrl = validUrl(item?.image_full_url)
        ? item!.image_full_url
        : validUrl(product.images?.[0]) ? product.images[0] : null

      if (!imageUrl) { errors.push(`no valid url: ${product.sku}`); continue }

      try {
        const res = await fetch(imageUrl)
        if (!res.ok) { errors.push(`fetch ${res.status}: ${product.sku}`); continue }
        const buf = await res.arrayBuffer()
        const path = `gs/${product.sku}/0.jpg`

        const { error: upErr } = await supabase.storage
          .from('product-images')
          .upload(path, buf, { upsert: true, contentType: 'image/jpeg' })

        if (upErr) { errors.push(`upload: ${product.sku}: ${upErr.message}`); continue }

        const additional = item?.additional_images?.filter(validUrl).slice(0, 3) ?? []
        const newImages = [`${storageBase}/${path}`, ...additional]
        await supabase.from('products').update({ images: newImages }).eq('id', product.id)
        imagesDownloaded++
      } catch (e) {
        errors.push(`exception: ${product.sku}: ${(e as Error).message}`)
      }
    }

    // 5b. Supprimer les produits GS absents du catalogue (tailles d'abord, puis produit)
    const gsSKUs = new Set(catalog.map((c: GsProduct) => c.sku))
    const { data: orphanedProducts } = await supabase
      .from('products')
      .select('id, sku')
      .not('sku', 'is', null)

    const toDelete = (orphanedProducts ?? []).filter(
      (p: { sku: string }) => !gsSKUs.has(p.sku)
    )
    if (toDelete.length > 0) {
      const idsToDelete = toDelete.map((p: { id: string }) => p.id)
      await supabase.from('product_sizes').delete().in('product_id', idsToDelete)
      await supabase.from('products').delete().in('id', idsToDelete)
    }

    // Normaliser les prix de tous les produits vers le format X9.99
    const { data: allProducts } = await supabase.from('products').select('id, price_sale')
    const toRound = (allProducts ?? []).filter((p: { price_sale: number }) =>
      p.price_sale !== FREE_SHIPPING_PRICE && Math.abs(toShopPrice(p.price_sale) - p.price_sale) > 0.001
    )
    if (toRound.length > 0) {
      await Promise.all(toRound.map((p: { id: string; price_sale: number }) =>
        supabase.from('products').update({ price_sale: toShopPrice(p.price_sale) }).eq('id', p.id)
      ))
    }

    return new Response(
      JSON.stringify({
        ok: true,
        products_synced: catalog.length,
        products_deleted: toDelete.length,
        sizes_synced: dedupedSizes.length,
        sizes_replaced: conflicting.length,
        sizes_sold_out: staleSizes.length,
        images_cached: imagesDownloaded,
        images_pending: Math.max(0, totalNeedsImg - imagesDownloaded),
        prices_normalized: toRound.length,
        errors,
      }),
      { headers: { ...CORS, 'Content-Type': 'application/json' } },
    )
  } catch (e) {
    return new Response(
      JSON.stringify({ ok: false, error: (e as Error).message }),
      { headers: { ...CORS, 'Content-Type': 'application/json' } },
    )
  }
})

interface GsSize {
  id: number
  barcode: string
  size_us: string
  size_eu: string
  offer_price: number
  presented_price: number
  available_quantity: number
}

interface GsProduct {
  id: number
  sku: string
  name: string
  brand_name: string
  image_full_url: string
  additional_images: string[]
  sizes: GsSize[]
}
