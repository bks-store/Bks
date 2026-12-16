import { useState, type CSSProperties } from 'react'
import { IMAGES, resizedImage, cutoutFallback } from '../config/images'

const MAX_RETRIES = 2

interface Props {
  src?: string
  alt: string
  className?: string
  loading?: 'eager' | 'lazy'
  fetchpriority?: 'high' | 'low' | 'auto'
  style?: CSSProperties
  imgWidth?: number
}

export default function SmartImage({ src, alt, className = '', loading = 'lazy', fetchpriority, style, imgWidth = 600 }: Props) {
  const isPriority = loading === 'eager' || fetchpriority === 'high'
  // Photo détourée absente → photo d'origine
  const [fallbackFor, setFallbackFor] = useState<string | null>(null)
  const effective = src && fallbackFor === src ? cutoutFallback(src, imgWidth) ?? src : src
  const optimized = effective ? resizedImage(effective, imgWidth) : undefined
  const canFallback = !!src && fallbackFor !== src && cutoutFallback(src, imgWidth) !== null
  // États rattachés à l'adresse de la photo : une remise à zéro dans un effet passerait après
  // le onLoad d'une photo en cache et la laisserait invisible
  const [retry, setRetry] = useState<{ src?: string; n: number }>({ n: 0 })
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null)
  const attempt = retry.src === optimized ? retry.n : 0

  if (!optimized || attempt > MAX_RETRIES) {
    return (
      <div className={`img-fallback ${className}`} role="img" aria-label={alt} style={style}>
        <img src={IMAGES.logo.onDark} alt="" aria-hidden="true" />
      </div>
    )
  }

  // Nouvel essai seulement après une vraie erreur, jamais parce que le réseau est lent
  const url = attempt === 0 ? optimized : `${optimized}${optimized.includes('?') ? '&' : '?'}_r=${attempt}`
  const loaded = loadedUrl === url

  return (
    <>
      {/* Le placeholder reprend la classe de l'image : celui de la photo de survol reste invisible */}
      {!loaded && <div className={`img-placeholder ${className}`} style={{ position: 'absolute', inset: 0 }} aria-hidden="true" />}
      <img
        key={url}
        src={url}
        alt={alt}
        className={className}
        loading={isPriority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={isPriority ? 'high' : 'auto'}
        style={loaded ? style : { ...style, opacity: 0 }}
        onLoad={() => setLoadedUrl(url)}
        onError={() => {
          if (canFallback) { setFallbackFor(src!); return }
          setTimeout(() => setRetry({ src: optimized, n: attempt + 1 }), attempt < MAX_RETRIES ? 1500 * (attempt + 1) : 0)
        }}
      />
    </>
  )
}
