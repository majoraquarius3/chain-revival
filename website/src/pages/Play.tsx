import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useSiteSettings } from '../hooks/useSiteSettings'
import { WindowsDownload, WindowsDownloadDetails } from './Download'

type Availability = 'checking' | 'ready' | 'offline' | 'error'

export function LegacyDownloadRoute() {
  const { search } = useLocation()
  return <Navigate replace to={{ pathname: '/play', search, hash: '#windows-download' }} />
}

export function Play() {
  const { hash } = useLocation()
  const { settings, loading } = useSiteSettings()
  const [availability, setAvailability] = useState<Availability>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    const timeout = setTimeout(() => controller.abort(), 8_000)
    fetch('/api/browser-game', {
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
    }).then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('No game status')
      }
      const body: unknown = await response.json()
      if (typeof body !== 'object' || body === null || !('ready' in body) || typeof body.ready !== 'boolean') {
        throw new Error('Invalid game status')
      }
      if (!disposed) setAvailability(body.ready ? 'ready' : 'offline')
    }).catch(() => {
      if (!disposed) setAvailability('error')
    }).finally(() => clearTimeout(timeout))
    return () => {
      disposed = true
      clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt])

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Play Chain Revival'
    return () => { document.title = previousTitle }
  }, [])

  useEffect(() => {
    if (!hash) window.scrollTo(0, 0)
  }, [hash])

  useEffect(() => {
    if (hash === '#windows-download' && settings.download_enabled && !loading) {
      document.getElementById('windows-download')?.scrollIntoView()
    }
  }, [hash, loading, settings.download_enabled])

  function retry() {
    setAvailability('checking')
    setAttempt(n => n + 1)
  }

  return (
    <>
      <section className="mx-auto max-w-[1040px] px-6 py-12 sm:py-16 lg:px-10">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-olive-300">Public beta</p>
        <h1 className="mt-3 font-display text-5xl uppercase text-cream sm:text-7xl">Play Chain Revival</h1>
        <p className="mt-4 text-base leading-relaxed text-mist">
          Download the Windows game or play directly in your browser.
        </p>
        <div className={`mt-8 grid gap-5 ${settings.download_enabled ? 'md:grid-cols-2' : ''}`}>
          {settings.download_enabled && (
            <WindowsDownload
              downloadUrl={settings.download_url}
              gameVersion={settings.game_version}
              releaseMetadata={settings.game_release}
            />
          )}
          <section aria-labelledby="browser-play-title" className="relative min-w-0 border border-cream/15 bg-[#121411] p-5 sm:p-7">
            <span className="absolute left-0 top-0 h-0.5 w-14 bg-olive" />
            <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-mist">
              <span className="h-1.5 w-1.5 rounded-full bg-olive" />
              No install required
            </p>
            <h2 id="browser-play-title" className="font-display mt-3 text-4xl text-cream">Play in Browser</h2>
            <p className="mt-3 text-sm leading-relaxed text-mist">
              Play on a computer, phone, or tablet. Use your existing account for public multiplayer and saved results,
              or play as a guest in Survival, 1v1 vs AI, and invite-only Farm Fight.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-mist">
              The first load downloads the game’s assets. On a phone, turn it sideways to use the touch toolbar.
            </p>
            <p className="mt-5 text-sm text-mist" role="status" aria-live="polite">
              {availability === 'checking' && 'Checking if the browser build is online…'}
              {availability === 'ready' && 'Browser build ready.'}
              {availability === 'offline' && 'The browser beta is not available on this server yet.'}
              {availability === 'error' && 'Could not reach the game server. Check your connection and try again.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-4">
              {availability === 'ready' && <a href="/game/" className="btn-signal">Launch Game</a>}
              {(availability === 'offline' || availability === 'error') && (
                <button type="button" onClick={retry} className="btn-line">Check Again</button>
              )}
              <Link to="/how-to-play" className="text-sm text-cream underline underline-offset-4">How to Play</Link>
            </div>
          </section>
        </div>
      </section>
      {settings.download_enabled && <WindowsDownloadDetails />}
    </>
  )
}
