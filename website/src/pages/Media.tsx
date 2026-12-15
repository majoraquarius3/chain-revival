import { Link } from 'react-router-dom'
import { FieldGuideLayout, GuideSection } from '../components/FieldGuideLayout'
import { GameplayScreenshot } from '../components/GameplayScreenshot'
import { screenshots, videos, youtubeChannel } from '../lib/media'

const uploadDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

export function Media() {
  return (
    <FieldGuideLayout
      eyebrow="From the game"
      title="Media"
      intro="See how Chain Revival plays today, then look back at the latest videos from development."
    >
      <GuideSection title="Gameplay screenshots">
        <p>Captured in the current development build. Select any screenshot to see it full size.</p>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          {screenshots.map(shot => <GameplayScreenshot key={shot.source} {...shot} />)}
        </div>
      </GuideSection>

      <GuideSection title="Latest YouTube uploads">
        <div className="grid gap-4 sm:grid-cols-2">
          {videos.map(({ id, title, date }) => (
            <figure key={id} className="overflow-hidden border border-cream/15 bg-black/30">
              <iframe
                className="block aspect-video w-full"
                src={`https://www.youtube-nocookie.com/embed/${id}`}
                title={title}
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
              <figcaption className="space-y-1 border-t border-cream/15 px-4 py-3 text-sm">
                <a href={`https://www.youtube.com/watch?v=${id}`} target="_blank" rel="noreferrer" className="block font-semibold text-cream underline-offset-4 hover:underline">{title}</a>
                <time dateTime={date}>{uploadDate.format(new Date(date))}</time>
              </figcaption>
            </figure>
          ))}
        </div>
        <p><a href={youtubeChannel} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-cream">See all uploads on YouTube</a>.</p>
      </GuideSection>

      <div className="flex flex-wrap gap-3">
        <Link className="btn-signal" to="/play">Play Now</Link>
        <Link className="btn-line" to="/how-to-play">How to Play</Link>
      </div>
    </FieldGuideLayout>
  )
}
