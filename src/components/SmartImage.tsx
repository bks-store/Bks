import { useState, useEffect, type CSSProperties } from 'react'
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
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setAttempt(0)
    setLoaded(false)
    setFailed(false)
  }, [optimized])

  if (!optimized || failed) {
    return (
      <div className={`img-fallback ${className}`} role="img" aria-label={alt} style={style}>
        <img src={IMAGES.logo.onDark} alt="" aria-hidden="true" />
      </div>
    )
  }

  // Nouvel essai seulement après une vraie erreur, jamais parce que le réseau est lent
  const url = attempt === 0 ? optimized : `${optimized}${optimized.includes('?') ? '&' : '?'}_r=${attempt}`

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
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (canFallback) { setFallbackFor(src!); return }
          if (attempt < MAX_RETRIES) setTimeout(() => setAttempt(a => a + 1), 1500 * (attempt + 1))
          else setFailed(true)
        }}
      />
    </>
  )
}
