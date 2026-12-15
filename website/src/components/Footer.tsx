import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/AuthProvider'
import { useSiteSettings } from '../hooks/useSiteSettings'

export function Footer() {
  const { user, profile, signOut } = useAuth()
  const { settings } = useSiteSettings()
  const [email, setEmail] = useState('')
  const [subscribing, setSubscribing] = useState(false)
  const [subscribed, setSubscribed] = useState(false)

  async function handleSubscribe(e: React.FormEvent) {
    e.preventDefault()
    setSubscribing(true)
    const { error } = await supabase
      .from('newsletter_subscribers')
      .upsert(
        { email: email.trim().toLowerCase(), unsubscribed_at: null },
        { onConflict: 'email' },
      )
    setSubscribing(false)
    if (!error) { setSubscribed(true); setEmail('') }
  }

  return (
    <footer className="border-t border-cream/10 bg-field py-10">
      <div className="mx-auto max-w-[1240px] px-6 text-center text-sm text-mist lg:px-10">
        {!subscribed ? (
          <form onSubmit={handleSubscribe} className="mb-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
            <span className="text-cream/70">Get game updates</span>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="your@email.com"
              required
              className="w-52 border border-cream/15 bg-black/30 px-3 py-1.5 text-sm text-cream outline-none placeholder:text-mist/70 focus:border-signal"
            />
            <button
              type="submit"
              disabled={subscribing}
              className="btn-signal px-4 py-2 disabled:opacity-50"
            >
              {subscribing ? '...' : 'Subscribe'}
            </button>
          </form>
        ) : (
          <p className="mb-6 text-sm text-olive">Subscribed.</p>
        )}
        <p>&copy; {new Date().getFullYear()} Chain Revival. All rights reserved.</p>
        <p className="mt-1">Chain Revival is a free, community-led project inspired by Chain of Command by 2AM Games. We're bringing back a game we love and have no plans to charge for it or make money from it.</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-white">
          <Link to="/live-games" className="hover:underline underline-offset-4">Live Games</Link>
          <Link to="/history" className="hover:underline underline-offset-4">History of Chain of Command</Link>
          <Link to="/contribute" className="hover:underline underline-offset-4">Help Create the Fight</Link>
          <Link to="/how-to-play" className="hover:underline underline-offset-4">How to Play</Link>
          <Link to="/media" className="hover:underline underline-offset-4">Media</Link>
          <Link to="/privacy" className="hover:underline underline-offset-4">Privacy Policy</Link>
          <Link to="/terms" className="hover:underline underline-offset-4">Terms of Service</Link>
          {user ? (
            <>
              {settings.bugreports_enabled && (
                <Link to="/bugs" className="hover:underline underline-offset-4">Bug Report</Link>
              )}
              {settings.feedback_enabled && (
                <Link to="/feedback" className="hover:underline underline-offset-4">Feedback</Link>
              )}
              <Link to={`/player/${user.id}`} className="hover:underline underline-offset-4">{profile?.display_name ?? 'Account'}</Link>
              <button onClick={() => signOut()} className="hover:underline underline-offset-4">Sign out</button>
            </>
          ) : (
            <Link to="/login" className="hover:underline underline-offset-4">Sign in</Link>
          )}
        </div>
      </div>
    </footer>
  )
}
