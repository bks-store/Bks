import { useState, useMemo, useEffect, useRef } from 'react'
import { useParams, useSearchParams, Link } from 'react-router-dom'
import { SlidersHorizontal, X, ChevronDown } from 'lucide-react'
import ProductCard from '../components/ProductCard'
import { ProductGridSkeleton } from '../components/ProductCardSkeleton'
import { useTranslation } from '../i18n/useTranslation'
import { useContent } from '../context/ContentContext'
import { useProducts } from '../context/ProductsContext'
import { productsForRubrique } from '../lib/content'
import SmartImage from '../components/SmartImage'
import SEOHead from '../components/SEOHead'
import { sizeGroup, KIDS_GROUP } from '../lib/sizes'

const PRICE_RANGE_MINS = [0, 100, 150, 200]
const PRICE_RANGE_MAXES = [100, 150, 200, 9999]

export default function CataloguePage() {
  const { category, slug } = useParams()
  const { rubriqueBySlug, loading: contentLoading } = useContent()
  const { products: allProducts, loading: productsLoading } = useProducts()
  const rubrique = slug ? rubriqueBySlug(slug) : undefined
  const [searchParams, setSearchParams] = useSearchParams()
  const isNew = searchParams.get('nouveau') === 'true'
  const rawQuery = (searchParams.get('q') ?? '').trim()
  const query = rawQuery.toLowerCase()
  const { t } = useTranslation()

  // URL est la source de vérité pour les filtres → le bouton retour retrouve toujours le bon état
  const selectedBrands = searchParams.getAll('brand')
  const setSelectedBrands = (brands: string[]) =>
    setSearchParams(prev => {
      prev.delete('brand'); prev.delete('p')
      brands.forEach(b => prev.append('brand', b))
      return prev
    }, { replace: true })
  const selectedSizes = searchParams.getAll('size')
  const setSelectedSizes = (sizes: string[]) =>
    setSearchParams(prev => {
      prev.delete('size'); prev.delete('p')
      sizes.forEach(s => prev.append('size', s))
      return prev
    }, { replace: true })
  const priceParam = searchParams.get('price')
  const selectedPrice = priceParam !== null ? Number(priceParam) : null
  const setSelectedPrice = (p: number | null) =>
    setSearchParams(prev => {
      prev.delete('p')
      if (p === null) prev.delete('price')
      else prev.set('price', String(p))
      return prev
    }, { replace: true })
  const sortByParam = searchParams.get('tri') as 'nouveautes' | 'prix-asc' | 'prix-desc' | null
  const sortBy = sortByParam ?? 'nouveautes'
  const setSortBy = (v: 'nouveautes' | 'prix-asc' | 'prix-desc') =>
    setSearchParams(prev => {
      prev.delete('p')
      if (v === 'nouveautes') prev.delete('tri')
      else prev.set('tri', v)
      return prev
    }, { replace: true })
  const pageParam = searchParams.get('p')
  const page = pageParam !== null ? Math.max(1, Number(pageParam)) : 1
  const setPage = (n: number | ((prev: number) => number)) => {
    const next = typeof n === 'function' ? n(page) : n
    setSearchParams(prev => {
      if (next <= 1) prev.delete('p')
      else prev.set('p', String(next))
      return prev
    }, { replace: true })
  }
  const [filtersOpen, setFiltersOpen] = useState(false)
  const PAGE_SIZE = 12
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollPosRef = useRef(0)

  const scrollToGrid = () => window.scrollTo({ top: 0, behavior: 'smooth' })

  useEffect(() => {
    if (!filtersOpen) {
      requestAnimationFrame(() => window.scrollTo(0, scrollPosRef.current))
    } else {
      scrollPosRef.current = window.scrollY
    }
    return undefined
  }, [filtersOpen])

  const toggle = <T,>(list: T[], setList: (v: T[]) => void, value: T) =>
    setList(list.includes(value) ? list.filter(x => x !== value) : [...list, value])

  // Lecture des tailles depuis prev (état le plus récent) pour éviter la race condition
  // quand on clique plusieurs tailles rapidement avant le re-render
  const toggleSize = (size: string) =>
    setSearchParams(prev => {
      const current = prev.getAll('size')
      prev.delete('size'); prev.delete('p')
      if (current.includes(size)) {
        current.filter(s => s !== size).forEach(s => prev.append('size', s))
      } else {
        [...current, size].forEach(s => prev.append('size', s))
        try { localStorage.setItem('bks_size', size) } catch {}
      }
      return prev
    }, { replace: true })

  const clearAll = () => {
    setSearchParams(prev => {
      prev.delete('brand'); prev.delete('size'); prev.delete('price'); prev.delete('p')
      return prev
    }, { replace: true })
  }

  const BRANDS = [...new Set(allProducts.map(p => p.brand))].sort()

  // Boutons de pointure : une par pointure entière réellement disponible (demi et tiers inclus), enfant regroupé
  const SIZE_GROUPS = useMemo(() => {
    const groups = new Set<string>()
    for (const p of allProducts) for (const s of p.sizes) if (s.available) groups.add(sizeGroup(s.size))
    const adult = [...groups].filter(g => g !== KIDS_GROUP).sort((a, b) => Number(a) - Number(b))
    return groups.has(KIDS_GROUP) ? [KIDS_GROUP, ...adult] : adult
  }, [allProducts])

  const filtered = useMemo(() => {
    let products = rubrique ? productsForRubrique(rubrique, allProducts) : [...allProducts]
    if (category) products = products.filter(p => p.category === category)
    if (isNew) products = products.filter(p => p.isNew)
    if (query) products = products.filter(p => `${p.brand} ${p.name}`.toLowerCase().includes(query))
    if (selectedBrands.length) products = products.filter(p => selectedBrands.includes(p.brand))
    if (selectedSizes.length) products = products.filter(p => p.sizes.some(s => s.available && selectedSizes.includes(sizeGroup(s.size))))
    if (selectedPrice !== null) {
      products = products.filter(p => p.price >= PRICE_RANGE_MINS[selectedPrice] && p.price < PRICE_RANGE_MAXES[selectedPrice])
    }
    switch (sortBy) {
      case 'prix-asc': products.sort((a, b) => a.price - b.price); break
      case 'prix-desc': products.sort((a, b) => b.price - a.price); break
      default: if (rubrique?.ruleType !== 'manual') {
        const sizes = (p: typeof products[number]) => p.sizes.filter(s => s.available).length
        products.sort((a, b) => Number(b.isNew) - Number(a.isNew) || sizes(b) - sizes(a))
      }
    }
    return products
  }, [rubrique, category, isNew, query, selectedBrands, selectedSizes, selectedPrice, sortBy, allProducts])

  const pageTitle = rubrique ? rubrique.name
    : rawQuery ? `« ${rawQuery} »`
    : category === 'streetwear' ? t.catalogue.streetwear
    : category === 'accessoires' ? t.catalogue.accessoires
    : isNew ? t.catalogue.nouveautes
    : t.catalogue.sneakers

  const activeCount = selectedBrands.length + selectedSizes.length + (selectedPrice !== null ? 1 : 0)
  const countLabel = `${filtered.length} ${filtered.length !== 1 ? t.catalogue.resultsPlural : t.catalogue.results}`
  const totalPages = Math.ceil(filtered.length / PAGE_SIZE)
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  if (slug && !rubrique) {
    if (contentLoading) return <div className="container" style={{minHeight:'60vh'}} />
    return (
      <div className="container">
        <div className="empty" style={{paddingBlock:'8rem'}}>
          <p className="eyebrow" style={{marginBottom:'1rem'}}>404</p>
          <h1 className="display h-lg" style={{marginBottom:'2rem'}}>Rubrique introuvable</h1>
          <Link to="/catalogue" className="btn btn--solid">{t.sections.seeAllCatalogue}</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="container">
      <SEOHead
        path="/catalogue"
        titleFr="Catalogue sneakers — Jordan, Nike, Adidas, New Balance"
        titleEn="Sneakers catalogue — Jordan, Nike, Adidas, New Balance"
        descFr="Catalogue sneakers BKS — Jordan, Nike, Adidas, New Balance. Boutique à Dinan, Bretagne (30 min Saint-Malo). Livraison Colissimo France & Europe."
        descEn="BKS sneaker catalogue — Jordan, Nike, Adidas, New Balance. Shop in Dinan, Brittany (30 min from Saint-Malo). Colissimo delivery France & Europe."
      />
      <header className={`page-head ${rubrique?.coverUrl ? 'rubrique-head' : ''}`}>
        <div className={rubrique?.coverUrl ? 'rubrique-head__text' : ''}>
          <nav className="crumbs" aria-label="Fil d'Ariane">
            <Link to="/">Accueil</Link><span>/</span><span aria-current="page">{pageTitle}</span>
          </nav>
          <h1 className="display h-lg">{pageTitle}</h1>
          {rubrique?.coverUrl && <span className="rubrique-head__accent" aria-hidden="true" />}
          {rubrique?.description && <p className="lead">{rubrique.description}</p>}
        </div>
        {rubrique?.coverUrl && (
          <div className="rubrique-head__media"><SmartImage src={rubrique.coverUrl} alt={rubrique.name} loading="eager" /></div>
        )}
      </header>

      {/* Bandeau taille — uniquement sur sneakers/nouveautés/catalogue général */}
      {!rubrique && !query && category !== 'streetwear' && category !== 'accessoires' && (
        <div style={{
          borderBottom: '1px solid var(--line)',
          paddingBlock: '1.25rem 1rem',
          marginBottom: '0.25rem',
        }}>
          <div style={{display:'flex', alignItems:'center', gap:'0.75rem', flexWrap:'wrap'}}>
            <span style={{
              fontSize: '0.75rem',
              fontWeight: 600,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: 'var(--ink-soft)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}>
              Votre taille
            </span>
            <div style={{display:'flex', flexWrap:'wrap', gap:'0.4rem'}}>
              {SIZE_GROUPS.map(size => (
                <button
                  key={size}
                  onClick={() => toggleSize(size)}
                  aria-pressed={selectedSizes.includes(size)}
                  style={{
                    padding: '0.3rem 0.65rem',
                    fontSize: '0.8125rem',
                    fontWeight: selectedSizes.includes(size) ? 600 : 400,
                    border: selectedSizes.includes(size) ? '1.5px solid var(--ink)' : '1px solid var(--line)',
                    borderRadius: '3px',
                    background: selectedSizes.includes(size) ? 'var(--ink)' : 'transparent',
                    color: selectedSizes.includes(size) ? 'var(--btn-ink)' : 'var(--ink)',
                    cursor: 'pointer',
                    transition: 'all 0.12s',
                    lineHeight: 1,
                  }}
                >
                  {size === KIDS_GROUP ? 'Enfant' : size}
                </button>
              ))}
            </div>
            {selectedSizes.length > 0 && (
              <button
                onClick={() => setSelectedSizes([])}
                style={{
                  fontSize: '0.75rem',
                  color: 'var(--ink-soft)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  padding: 0,
                  flexShrink: 0,
                }}
              >
                Effacer
              </button>
            )}
          </div>
        </div>
      )}

      <div className="toolbar">
        <span>{countLabel}</span>
        <div style={{display:'flex', alignItems:'center', gap:'1.5rem'}}>
          <button className="filter-btn filter-btn--mobile" onClick={() => setFiltersOpen(true)}>
            <SlidersHorizontal size={15} strokeWidth={1.5} />
            {t.catalogue.filters}{activeCount > 0 && ` (${activeCount})`}
          </button>
          <label style={{position:'relative', display:'inline-flex', alignItems:'center'}}>
            <select className="select" value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)} aria-label="Trier">
              <option value="nouveautes">{t.catalogue.sort.new}</option>
              <option value="prix-asc">{t.catalogue.sort.priceAsc}</option>
              <option value="prix-desc">{t.catalogue.sort.priceDesc}</option>
            </select>
            <ChevronDown size={14} strokeWidth={1.5} style={{position:'absolute', right:0, pointerEvents:'none'}} />
          </label>
        </div>
      </div>

      <div className="catalog">
        <aside className={`filters ${filtersOpen ? 'is-open' : ''}`} aria-label={t.catalogue.filters}>
          {filtersOpen && (
            <div className="filters__top">
              <span className="eyebrow">{t.catalogue.filters}</span>
              <button className="icon-btn" onClick={() => setFiltersOpen(false)} aria-label="Fermer"><X size={20} strokeWidth={1.4} /></button>
            </div>
          )}

          <div className="filter-group">
            <h3 className="eyebrow">{t.catalogue.brand}</h3>
            <label className="check">
              <input type="checkbox" checked={selectedBrands.length === 0} onChange={() => setSelectedBrands([])} />
              <span>Tout</span>
            </label>
            {BRANDS.map(brand => (
              <label key={brand} className="check">
                <input type="checkbox" checked={selectedBrands.includes(brand)} onChange={() => toggle(selectedBrands, setSelectedBrands, brand)} />
                <span>{brand}</span>
              </label>
            ))}
          </div>

          <div className="filter-group">
            <h3 className="eyebrow">{t.catalogue.price}</h3>
            {t.catalogue.price_ranges.map((label, i) => (
              <label key={label} className="check">
                <input type="checkbox" checked={selectedPrice === i} onChange={() => setSelectedPrice(selectedPrice === i ? null : i)} />
                <span>{label}</span>
              </label>
            ))}
          </div>

          {activeCount > 0 && (
            <button className="link-arrow" style={{marginTop:'1.5rem'}} onClick={clearAll}>{t.catalogue.clearAll}</button>
          )}

          {filtersOpen && (
            <button className="btn btn--solid btn--block" style={{marginTop:'2rem'}} onClick={() => setFiltersOpen(false)}>
              {t.sections.seeAll} — {countLabel}
            </button>
          )}
        </aside>

        <div ref={gridRef}>
          {filtered.length === 0 ? (
            <div className="empty">
              <h2 className="display h-md">{t.catalogue.noResults}</h2>
              <p className="lead" style={{marginBottom:'2rem'}}>{t.catalogue.noResultsSub}</p>
              <button className="btn btn--outline" onClick={clearAll}>{t.catalogue.clearFilters}</button>
            </div>
          ) : productsLoading ? (
            <div className="pgrid">
              <ProductGridSkeleton count={12} />
            </div>
          ) : (
            <>
              <div className="pgrid">
                {paginated.map((p, i) => <ProductCard key={p.id} product={p} priority={i < 6} />)}
              </div>
              {totalPages > 1 && (
                <nav className="pagination" aria-label="Pages">
                  <button
                    className="pagination__btn"
                    onClick={() => { setPage(p => p - 1); scrollToGrid() }}
                    disabled={page === 1}
                    aria-label="Page précédente"
                  >
                    ←
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(n => (
                    <button
                      key={n}
                      className={`pagination__btn ${n === page ? 'is-active' : ''}`}
                      onClick={() => { setPage(n); scrollToGrid() }}
                      aria-current={n === page ? 'page' : undefined}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    className="pagination__btn"
                    onClick={() => { setPage(p => p + 1); scrollToGrid() }}
                    disabled={page === totalPages}
                    aria-label="Page suivante"
                  >
                    →
                  </button>
                </nav>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
