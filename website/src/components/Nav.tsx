import { Link, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useSiteSettings } from '../hooks/useSiteSettings'
import { DISCORD_URL } from '../lib/brand'
import { Logo } from './Logo'

interface NavProps {
  user: { id: string; email?: string } | null
  profile: { display_name: string; is_admin: boolean } | null
  onSignOut: () => void
}

export function Nav({ user, profile, onSignOut }: NavProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  const { settings } = useSiteSettings()
  const onHome = location.pathname === '/'

  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname])

  const textLink = 'text-[12px] font-semibold uppercase tracking-[0.16em] text-cream/75 transition-colors hover:text-cream'
  const textLinkActive = 'text-[12px] font-semibold uppercase tracking-[0.16em] text-cream'

  return (
    <header className="sticky top-0 z-50 bg-black/25 backdrop-blur-md">
      <div className="mx-auto flex h-[4.5rem] max-w-[1240px] items-center justify-between gap-6 px-6 lg:px-10">
        <Link to="/" aria-label="Chain Revival home">
          <Logo />
        </Link>

        <nav className="hidden items-center gap-5 xl:flex xl:gap-8" aria-label="Primary">
          <div className="flex items-center gap-4 lg:gap-5">
            {onHome ? (
              <a href="#gameplay" className={textLink}>Gameplay</a>
            ) : (
              <Link to="/" className={location.pathname === '/' ? textLinkActive : textLink}>Home</Link>
            )}
            <Link to="/media" className={location.pathname === '/media' ? textLinkActive : textLink}>Media</Link>
            {settings.announcements_enabled && (
              <Link to="/news" className={location.pathname.startsWith('/news') ? textLinkActive : textLink}>
                News
              </Link>
            )}
            {settings.leaderboard_enabled && (
              <Link to="/leaderboard" className={location.pathname.startsWith('/leaderboard') ? textLinkActive : textLink}>
                Leaderboard
              </Link>
            )}
            {settings.regiments_enabled && (
              <Link to="/regiments" className={location.pathname.startsWith('/regiments') ? textLinkActive : textLink}>
                Regiments
              </Link>
            )}
            {user && settings.bugreports_enabled && (
              <Link to="/bugs" className={location.pathname.startsWith('/bugs') ? textLinkActive : textLink}>
                Bug Report
              </Link>
            )}
            {user && settings.feedback_enabled && (
              <Link to="/feedback" className={location.pathname.startsWith('/feedback') ? textLinkActive : textLink}>
                Feedback
              </Link>
            )}
            {user ? (
              <>
                <Link to={`/player/${user.id}`} className={textLink}>
                  {profile?.display_name ?? 'Account'}
                </Link>
                <button onClick={onSignOut} className={textLink}>
                  Sign Out
                </button>
              </>
            ) : (
              <Link to="/login" className={location.pathname.startsWith('/login') ? textLinkActive : textLink}>
                Sign In
              </Link>
            )}
            {profile?.is_admin && (
              <Link to="/admin" className={location.pathname.startsWith('/admin') ? textLinkActive : textLink}>
                Admin
              </Link>
            )}
          </div>
          <div className="flex items-center gap-3">
            <a href={DISCORD_URL} target="_blank" rel="noreferrer" className="btn-line">
              Join Discord
            </a>
            <Link to="/play" className="btn-signal whitespace-nowrap" aria-current={location.pathname === '/play' ? 'page' : undefined}>
              Play Now
            </Link>
          </div>
        </nav>

        <button
          className="p-2 text-cream/80 hover:text-cream xl:hidden"
          onClick={() => setMenuOpen(open => !open)}
          aria-expanded={menuOpen}
          aria-label="Toggle menu"
        >
          <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            {menuOpen ? (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M6 18L18 6M6 6l12 12" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M4 6h16M4 12h16M4 18h16" />
            )}
          </svg>
        </button>
      </div>

      {menuOpen && (
        <div className="border-t border-cream/10 bg-field px-6 py-4 xl:hidden">
          <div className="flex flex-col gap-3">
            {onHome ? (
              <a href="#gameplay" onClick={() => setMenuOpen(false)} className={textLink}>Gameplay</a>
            ) : (
              <Link to="/" className={textLink}>Home</Link>
            )}
            <Link to="/media" className={location.pathname === '/media' ? textLinkActive : textLink}>Media</Link>
            {settings.announcements_enabled && (
              <Link to="/news" className={textLink}>News</Link>
            )}
            {settings.leaderboard_enabled && (
              <Link to="/leaderboard" className={textLink}>Leaderboard</Link>
            )}
            {settings.regiments_enabled && (
              <Link to="/regiments" className={textLink}>Regiments</Link>
            )}
            {user && settings.bugreports_enabled && (
              <Link to="/bugs" className={textLink}>Bug Report</Link>
            )}
            {user && settings.feedback_enabled && (
              <Link to="/feedback" className={textLink}>Feedback</Link>
            )}
            {user ? (
              <Link to={`/player/${user.id}`} className={textLink}>
                {profile?.display_name ?? 'Account'}
              </Link>
            ) : (
              <>
                <Link to="/login" className={textLink}>Sign In</Link>
                <Link to="/login?mode=signup" className={textLink}>Create Account</Link>
              </>
            )}
            {profile?.is_admin && (
              <Link to="/admin" className={textLink}>Admin</Link>
            )}
            <a href={DISCORD_URL} target="_blank" rel="noreferrer" className="btn-line mt-2">
              Join Discord
            </a>
            <Link to="/play" onClick={() => setMenuOpen(false)} className="btn-signal" aria-current={location.pathname === '/play' ? 'page' : undefined}>
              Play Now
            </Link>
            {user && (
              <button onClick={onSignOut} className="mt-2 text-left text-sm text-mist hover:text-cream">
                Sign out
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  )
}
