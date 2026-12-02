interface Env {
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
}

const COUNTRY_TO_CURRENCY: Record<string, string> = {
  GB: 'GBP',
  CH: 'CHF',
  US: 'USD',
  CA: 'CAD',
}

const FALLBACK_RATES: Record<string, number> = {
  GBP: 0.84,
  CHF: 0.95,
  USD: 1.08,
  CAD: 1.47,
}

// Cache module-level (partagé entre requêtes sur la même instance)
let ratesCache: { rates: Record<string, number>; fetchedAt: number } | null = null
const CACHE_TTL = 6 * 3600 * 1000

async function getLatestRates(): Promise<Record<string, number>> {
  if (ratesCache && Date.now() - ratesCache.fetchedAt < CACHE_TTL) {
    return ratesCache.rates
  }
  try {
    const r = await fetch(
      'https://api.frankfurter.app/latest?base=EUR&symbols=GBP,CHF,USD,CAD',
      { signal: AbortSignal.timeout(3000) },
    )
    if (!r.ok) throw new Error('frankfurter error')
    const data = await r.json() as { rates: Record<string, number> }
    ratesCache = { rates: data.rates, fetchedAt: Date.now() }
    return ratesCache.rates
  } catch {
    return FALLBACK_RATES
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request } = context
  const ua = (request.headers.get('user-agent') ?? '').toLowerCase()
  const isBot = /googlebot|adsbot|bingbot|crawler|spider|prerender|headlesschrome/i.test(ua)

  // Cloudflare injecte le pays dans cf.country
  const cfCountry = (context.request as any).cf?.country as string | undefined
  const countryCode = isBot ? 'FR' : (cfCountry?.toUpperCase() ?? 'FR')

  const currency = COUNTRY_TO_CURRENCY[countryCode] ?? 'EUR'
  const rates = await getLatestRates()
  const rate = currency === 'EUR' ? 1 : (rates[currency] ?? FALLBACK_RATES[currency] ?? 1)

  return new Response(JSON.stringify({ currency, rate, countryCode, rates }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, max-age=0, no-store',
    },
  })
}
