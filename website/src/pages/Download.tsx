import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/AuthProvider'
import { formatReleaseDate, getTaggedAsset, matchGitHubReleaseDate, matchingPublishedAt } from '../lib/releaseMetadata'

function fileNameFromUrl(url: string) {
  if (!url) return 'Chain-Revival-Beta.zip'
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '')
    return name || 'Chain-Revival-Beta.zip'
  } catch {
    return 'Chain-Revival-Beta.zip'
  }
}

function DownloadArrow() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
      <path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

interface WindowsDownloadProps {
  downloadUrl: string
  gameVersion: string
  releaseMetadata: unknown
}

export function WindowsDownload({ downloadUrl: configuredUrl, gameVersion, releaseMetadata }: WindowsDownloadProps) {
  const downloadUrl = String(configuredUrl ?? '').trim()
  const hasDownload = downloadUrl !== ''
  const taggedAsset = getTaggedAsset(downloadUrl)
  const owner = taggedAsset?.owner
  const tag = taggedAsset?.tag ?? null
  const stamp = tag ? tag.slice(1) : String(gameVersion ?? '').trim()
  const version = hasDownload && stamp ? stamp : '—'
  const publishedAt = matchingPublishedAt(releaseMetadata, downloadUrl, stamp)
  const [legacyRelease, setLegacyRelease] = useState<{ url: string; date: string } | null>(null)
  useEffect(() => {
    if (!owner || !tag || publishedAt) return
    // Older builds lack game_release. Look up the exact tagged release, never
    // /latest (which excludes prereleases), and verify the attached ZIP.
    const controller = new AbortController()
    const request = async () => {
      try {
        const response = await fetch(
          `https://api.github.com/repos/${owner}/chain-revival/releases/tags/${encodeURIComponent(tag)}`,
          { signal: controller.signal },
        )
        if (!response.ok) return
        const date = matchGitHubReleaseDate(await response.json(), tag, downloadUrl)
        if (date && !controller.signal.aborted) setLegacyRelease({ url: downloadUrl, date })
      } catch {
        // Missing/rate-limited metadata must not break downloading the build.
      }
    }
    void request()
    return () => controller.abort()
  }, [downloadUrl, owner, publishedAt, tag])
  const releaseDate = formatReleaseDate(publishedAt ?? (legacyRelease?.url === downloadUrl ? legacyRelease.date : null))
  const fileName = fileNameFromUrl(downloadUrl)
  const specs = [
    ['Version', version],
    ['Release date', releaseDate],
  ]

  return (
    <section id="windows-download" aria-labelledby="windows-download-title" className="relative min-w-0 scroll-mt-24 border border-cream/15 bg-[#121411] p-5 sm:p-7">
      <span className="absolute left-0 top-0 h-0.5 w-14 bg-olive" />
      <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-mist">
        <span className="h-1.5 w-1.5 rounded-full bg-olive" />
        {hasDownload ? 'Latest Windows build' : 'Windows beta'}
      </p>
      <h2 id="windows-download-title" className="font-display mt-3 text-4xl text-cream">
        Download Game
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-mist">
        Get the desktop beta for Windows 10 or 11 (64-bit). Download the ZIP, extract it, and run the game.
      </p>
      <dl className="mt-5 grid grid-cols-2 divide-x divide-cream/15 border border-cream/15">
        {specs.map(([label, value]) => (
          <div key={label} className="px-4 py-3">
            <dt className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist">{label}</dt>
            <dd className="mt-1.5 text-sm text-cream">{value}</dd>
          </div>
        ))}
      </dl>

      {hasDownload ? (
        <a href={downloadUrl} className="btn-signal mt-6 flex w-full justify-between px-4 py-3.5">
          <span>Download Windows Beta</span>
          <DownloadArrow />
        </a>
      ) : (
        <button type="button" disabled className="btn-signal mt-6 flex w-full cursor-not-allowed justify-between px-4 py-3.5 opacity-60">
          <span>Download Windows Beta</span>
          <DownloadArrow />
        </button>
      )}
      <p className="mt-3 text-center text-[11px] tracking-wide text-mist">{fileName}</p>
      {!hasDownload && (
        <p className="mt-2 text-center text-[11px] text-mist">The build link is not published yet.</p>
      )}
    </section>
  )
}

export function WindowsDownloadDetails() {
  const { user } = useAuth()
  const bugHref = user ? '/bugs' : '/login'
  const feedbackHref = user ? '/feedback' : '/login'

  return (
    <>
      <section className="border-t border-cream/10">
        <div className="mx-auto grid max-w-4xl gap-6 px-6 py-12 md:grid-cols-2">
          <article className="border border-cream/15 bg-black/25 p-6 sm:p-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-olive">Before you deploy</p>
            <h2 className="font-display mt-3 text-5xl leading-none text-cream">System requirements</h2>
            <dl className="mt-6 divide-y divide-cream/10 text-sm">
              {[
                ['OS', 'Windows 10 / 11 (64-bit)'],
                ['CPU', 'Any modern x86_64'],
                ['RAM', '4 GB'],
                ['GPU', 'OpenGL 3.3 / Vulkan 1.0'],
                ['Storage', '~200 MB'],
                ['Network', 'Internet for online play'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-6 py-2.5">
                  <dt className="text-mist">{label}</dt>
                  <dd className="text-right text-cream">{value}</dd>
                </div>
              ))}
            </dl>
          </article>

          <article className="border border-cream/15 bg-black/25 p-6 sm:p-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-olive">Field manual</p>
            <h2 className="font-display mt-3 text-5xl leading-none text-cream">Installation</h2>
            <ol className="mt-6 space-y-3 text-sm text-cream/85">
              <li className="flex gap-3">
                <span className="font-semibold text-olive">1.</span>
                Download the .zip above
              </li>
              <li className="flex gap-3">
                <span className="font-semibold text-olive">2.</span>
                <span>
                  Extract it to any folder, for example <code className="bg-black/40 px-1.5 py-0.5 text-xs text-cream">C:\Games\ChainRevival</code>
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-semibold text-olive">3.</span>
                <span>
                  Run <code className="bg-black/40 px-1.5 py-0.5 text-xs text-cream">ChainRevival.exe</code>
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-semibold text-olive">4.</span>
                Sign in for public multiplayer and saved results, or select Play as Guest when available
              </li>
            </ol>
            <p className="mt-6 border-t border-cream/10 pt-4 text-xs leading-relaxed text-mist">
              Windows SmartScreen may warn on the first run. Choose “More info,” then “Run anyway.” The game is not code-signed yet.
            </p>
          </article>
        </div>

        {!user && (
          <div className="mx-auto max-w-4xl px-6 pb-12 text-center">
            <p className="text-sm text-mist">Don’t have an account yet?</p>
            <Link to="/login?mode=signup" className="btn-line mt-4">
              Create account
            </Link>
          </div>
        )}
      </section>

      <section className="bg-paper text-[#1c1e18]">
        <div className="mx-auto grid max-w-4xl gap-8 px-6 py-12 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#5e6356]">
              Player feedback // Bug reports
            </p>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-[#2f332c]">
              The beta moves quickly. Tell us what broke, or send a note from the match, and it goes to the team.
            </p>
          </div>
          <div className="border-t-2 border-signal bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link to={bugHref} className="btn-signal">
                {user ? 'Report a bug' : 'Sign in to report a bug'}
              </Link>
              <Link to={feedbackHref} className="inline-flex items-center justify-center border border-[#1c1e18]/20 px-4 py-3 text-[0.72rem] font-bold uppercase tracking-[0.16em] text-[#1c1e18] hover:bg-[#1c1e18]/5">
                {user ? 'Send feedback' : 'Sign in to send feedback'}
              </Link>
            </div>
            <p className="mt-4 text-sm text-[#5e6356]">
              Bug reports and feedback are tied to your Chain Revival account.
            </p>
          </div>
        </div>
      </section>
    </>
  )
}
