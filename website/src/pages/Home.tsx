import { Link } from 'react-router-dom'
import { DISCORD_URL, VIDEO_TITLE, YOUTUBE_URL, YOUTUBE_VIDEO_ID } from '../lib/brand'

const features = [
  {
    title: 'Tactical Combat',
    desc: 'Real-time squad-level tactics. Move, prone, face, and fire with precision. Every decision matters.',
    icon: 'crosshair',
  },
  {
    title: 'Rank & Prestige',
    desc: 'Earn Prestige Points from wins, kills, and terrain. Rise from Private to Captain through 10 military ranks.',
    icon: 'chevrons',
  },
  {
    title: 'Regiments',
    desc: 'Form or join a regiment. Build your team, assign officer ranks, and fight together for shared glory.',
    icon: 'squad',
  },
  {
    title: 'Competitive Play',
    desc: 'Real-time leaderboards, match history, and stats tracking. Every battle counts toward your legacy.',
    icon: 'bars',
  },
] as const

const fieldGuideLinks = [
  {
    path: '/history',
    title: 'History of Chain of Command',
    description: 'Go back to the original 2AM Games release and the community that kept it alive.',
  },
  {
    path: '/how-to-play',
    title: 'How to Play',
    description: 'Learn the controls and pick a mode for your first match.',
  },
  {
    path: '/contribute',
    title: 'Help Create the Fight',
    description: 'Find out how to contribute code, test builds, or help with game assets.',
  },
] as const

function FeatureIcon({ name }: { name: (typeof features)[number]['icon'] }) {
  const common = {
    viewBox: '0 0 24 24',
    className: 'h-7 w-7 shrink-0 text-olive',
    fill: 'none',
    'aria-hidden': true as const,
  }
  if (name === 'crosshair') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="5.25" stroke="currentColor" strokeWidth="1.5" />
        <path d="M12 2.5v3.25M12 18.25V21.5M2.5 12h3.25M18.25 12H21.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  if (name === 'chevrons') {
    return (
      <svg {...common}>
        <path d="M4.5 9.25 12 4.5l7.5 4.75M4.5 15.25 12 10.5l7.5 4.75M4.5 20.25 12 15.5l7.5 4.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  if (name === 'squad') {
    return (
      <svg {...common}>
        <circle cx="12" cy="7" r="2.25" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="5.75" cy="9" r="1.85" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="18.25" cy="9" r="1.85" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8.4 19.5v-1.2A3.4 3.4 0 0 1 11.8 15h.4a3.4 3.4 0 0 1 3.4 3.3v1.2M2.75 19.5v-.7a2.7 2.7 0 0 1 2.7-2.7h.35M21.25 19.5v-.7a2.7 2.7 0 0 0-2.7-2.7h-.35" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <path d="M5 19.5V11M12 19.5V6.5M19 19.5V14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M3.5 19.5h17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function Home() {
  return (
    <div>
      <section
        className="relative -mt-[4.5rem] flex min-h-dvh flex-col bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: 'url(/hero-field.jpg?v=3)' }}
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(8,10,8,0.42)_0%,rgba(8,10,8,0.18)_46%,rgba(5,6,5,0.78)_100%)]" />
        <div className="relative mx-auto flex w-full max-w-[1080px] flex-1 flex-col items-center px-5 pb-16 pt-[6.75rem] text-center sm:px-8">
          <p className="font-display text-[clamp(1.7rem,3.2vw,2.6rem)] leading-none tracking-[0.22em] text-olive">
            — Chain Revival —
          </p>
          <h1 className="font-display mt-4 max-w-full text-[clamp(2.55rem,5.4vw,4.7rem)] leading-[0.88]">
            <span className="hero-solid block xl:inline">A classic battlefield.</span>
            <span className="hero-hollow mt-[0.16em] block xl:mt-0 xl:ml-[0.22em] xl:inline">A new beginning.</span>
          </h1>
          <div className="mt-7 flex w-full max-w-md flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
            <Link to="/play" className="btn-signal px-5 py-3.5">
              Play Now
            </Link>
            <a href={DISCORD_URL} target="_blank" rel="noreferrer" className="btn-line bg-black/55 px-5 py-3.5">
              Join Discord
            </a>
          </div>
          <p className="mt-6 max-w-xl text-[15px] leading-relaxed text-cream/85 sm:text-base">
            The same <span className="text-olive">Chain of Command</span> you loved before, revived by fans for a new generation to enjoy.
          </p>

          <figure className="mt-9 w-full max-w-[680px]">
            <div className="border border-cream/25 bg-black shadow-[0_24px_70px_rgba(0,0,0,0.55)]">
              <iframe
                className="aspect-video w-full"
                src={`https://www.youtube-nocookie.com/embed/${YOUTUBE_VIDEO_ID}`}
                title={VIDEO_TITLE}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
            <figcaption className="mt-3 text-[10px] font-medium uppercase tracking-[0.22em] text-cream/70">
              <a href={YOUTUBE_URL} target="_blank" rel="noreferrer" className="hover:text-cream">
                Real gameplay footage
              </a>
            </figcaption>
          </figure>
        </div>
      </section>

      <section id="gameplay" className="border-t border-cream/10">
        <div className="mx-auto max-w-[1240px] px-6 py-20 lg:px-10 lg:py-28">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-olive">Gameplay</p>
          <h2 className="font-display mt-3 text-6xl leading-none text-cream sm:text-7xl">Built for tactical players.</h2>
          <div className="mt-12 grid gap-px bg-cream/10 sm:grid-cols-2">
            {features.map(feature => (
              <article key={feature.title} className="bg-field px-6 py-8">
                <h3 className="flex items-center gap-3 font-display text-4xl leading-none text-cream">
                  <FeatureIcon name={feature.icon} />
                  {feature.title}
                </h3>
                <p className="mt-3 max-w-md text-sm leading-relaxed text-mist">{feature.desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="field-guide-heading" className="border-t border-cream/10 bg-black/20">
        <div className="mx-auto max-w-[1240px] px-6 py-16 lg:px-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-olive">Field guide</p>
          <h2 id="field-guide-heading" className="font-display mt-3 text-5xl leading-none text-cream sm:text-6xl">Explore Chain Revival.</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {fieldGuideLinks.map(({ path, title, description }) => (
              <Link key={path} to={path} className="group border border-cream/15 bg-field p-6 transition-colors hover:border-olive/70 focus-visible:outline-2 focus-visible:outline-olive">
                <h3 className="flex items-start justify-between gap-3 font-display text-3xl leading-none text-cream">
                  {title}<span aria-hidden="true" className="text-xl leading-none text-olive">↗</span>
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-mist">{description}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
