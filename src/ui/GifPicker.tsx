import { useEffect, useRef, useState } from 'react'
import { searchGifs, type Gif } from '../lib/gifs'
import { useI18n } from '../i18n'
import { useSite } from './site'

/**
 * Selettore di GIF (GIPHY): tendenze all'apertura, ricerca mentre scrivi.
 * Le anteprime vengono da GIPHY; la GIF scelta viene poi inviata cifrata dall'app.
 */
export function GifPicker({ onPick, onClose }: { onPick: (g: Gif) => void; onClose: () => void }) {
  const { config } = useSite()
  const { t, lang } = useI18n()
  const L = t.chat
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Gif[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const abort = useRef<AbortController | null>(null)

  const load = (q: string, offset: number) => {
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    setLoading(true)
    setError(false)
    searchGifs(config.gifs, q, lang, offset, ctrl.signal)
      .then((page) => {
        setItems((prev) => (offset ? [...prev, ...page.items] : page.items))
        setNext(page.next)
      })
      .catch((e) => {
        if ((e as Error).name !== 'AbortError') setError(true)
      })
      .finally(() => {
        if (abort.current === ctrl) setLoading(false)
      })
  }

  // Ricerca con un piccolo ritardo mentre si scrive; tendenze se il campo è vuoto.
  useEffect(() => {
    const timer = setTimeout(() => load(query, 0), query ? 350 : 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  useEffect(() => () => abort.current?.abort(), [])

  return (
    <div className="sheet gif-sheet" role="dialog" aria-label="GIF">
      <div className="gif-head">
        <input
          className="gif-search"
          autoFocus
          value={query}
          maxLength={50}
          placeholder={L.gifSearchPh}
          enterKeyHint="search"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="ghost small" onClick={onClose}>
          {t.common.cancel}
        </button>
      </div>
      {!query && <div className="gif-section">{L.gifTrending}</div>}

      <div className="gif-grid">
        {items.map((g) => (
          <button key={g.id} className="gif-item" onClick={() => onPick(g)} title={g.title}>
            <img
              src={g.preview.url}
              alt={g.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              style={{ aspectRatio: `${g.preview.width} / ${g.preview.height}` }}
            />
          </button>
        ))}
      </div>

      {error && <p className="muted small center">{L.gifError}</p>}
      {!error && !loading && items.length === 0 && <p className="muted small center">{L.gifNone}</p>}
      {next !== null && !error && (
        <button className="ghost small gif-more" disabled={loading} onClick={() => load(query, next)}>
          {loading ? '…' : L.gifMore}
        </button>
      )}

      <div className="gif-foot">
        <span className="gif-powered">Powered by GIPHY</span>
        <span className="muted small">{L.gifPrivacy}</span>
      </div>
    </div>
  )
}
