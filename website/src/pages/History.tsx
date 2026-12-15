import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { FieldGuideLayout, GuideSection } from '../components/FieldGuideLayout'

const sources = {
  communityHistory: 'https://www.coccentral.com/CoC/Information/',
  gameClub: 'https://web.archive.org/web/20000229230140/http://2am.com/',
  advertisement: 'https://www.cgwmuseum.org/galleries/issues/cgw_182.pdf#page=174',
  gameSpot: 'https://www.gamespot.com/articles/2am-releases-chain-of-command/1100-2451918/',
  designerUpdate: 'https://www.tapatalk.com/groups/cocforum/news-from-mgg-t3850.html',
  chainHq: 'https://web.archive.org/web/20090907063707/http://www.chain-hq.com:80/',
  kava: 'https://www.gamedeveloper.com/business/why-finding-it-difficult-to-categorise-your-game-isn-t-necessarily-a-bad-thing',
  maps: 'https://www.coccentral.com/CoC/Maps/',
  screenshots: 'https://www.coccentral.com/CoC/Screenshots/',
}

const screenshots = [
  {
    title: 'Farm Fight mission selection',
    caption: 'The room shows both rosters and the minimum commander rank before the match starts.',
    href: 'https://www.coccentral.com/CoC/Screenshots/13.jpg',
  },
  {
    title: 'The battlefield and order bar',
    caption: 'Victory points sit over the map; each soldier has an order row along the bottom.',
    href: 'https://www.coccentral.com/CoC/Screenshots/15.jpg',
  },
]

function ArchiveLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className="text-cream underline decoration-olive underline-offset-4 hover:text-olive" href={href}>{children}</a>
}

function HistoryEntry({ era, title, children }: { era: string; title: string; children: ReactNode }) {
  return (
    <li className="grid gap-2 border-l-2 border-olive/55 py-4 pl-5 sm:grid-cols-[8rem_1fr] sm:gap-5">
      <p className="text-xs font-semibold uppercase tracking-[0.15em] text-olive sm:pt-1.5">{era}</p>
      <div>
        <h3 className="text-lg font-semibold text-cream">{title}</h3>
        <p className="mt-1">{children}</p>
      </div>
    </li>
  )
}

export function History() {
  return (
    <FieldGuideLayout
      eyebrow="From the archives"
      title="History of Chain of Command"
      intro="In 2AM Games’ Chain of Command, you gave orders to four soldiers. The person giving orders to you was another player. A match depended on how well those small teams worked together."
    >
      <GuideSection title="Four soldiers, a whole regiment">
        <p>Chain of Command was a real-time online tactics game set in Normandy during World War II, with U.S. and German sides fighting for victory points. You controlled your four soldiers directly, but a commander could coordinate several fireteams. A player who earned promotion could take on a larger command. Regiments gave regular groups a standing beyond any one match.</p>
        <p>The <ArchiveLink href={sources.advertisement}>September 1999 <em>Computer Gaming World</em> ad</ArchiveLink> sold the game on that arrangement. The original designer, Mark Granat, described why it mattered: a player still decided how to carry out an order. His explanation survives on the <ArchiveLink href={sources.chainHq}>archived Chain HQ site</ArchiveLink>.</p>
      </GuideSection>

      <GuideSection title="From 2AM to the community">
        <ol className="space-y-3">
          <HistoryEntry era="1997" title="Early testing">
            <ArchiveLink href={sources.communityHistory}>CoC Central’s history</ArchiveLink> traces the game to Mark Granat at 2AM and records early tests for the Game Club’s Founding Members.
          </HistoryEntry>
          <HistoryEntry era="1999–2000" title="The Game Club years">
            By September 1999, 2AM advertised it as a free download through the <ArchiveLink href={sources.gameClub}>2AM Online Game Club</ArchiveLink>. <ArchiveLink href={sources.gameSpot}>GameSpot’s April 2000 coverage</ArchiveLink> reported on a free beta and described the rank and command system.
          </HistoryEntry>
          <HistoryEntry era="2001" title="The original service goes quiet">
            In a <ArchiveLink href={sources.designerUpdate}>July 2001 update preserved by the CoC Forum</ArchiveLink>, Granat said 2AM’s games were not expected back online soon and described why attempts to find another host had stalled. Players stayed in touch on forums even after the original service went away.
          </HistoryEntry>
          <HistoryEntry era="Later years" title="The idea lives on">
            Fans kept resources and discussion online, including CoC Central and <ArchiveLink href={sources.chainHq}>Chain HQ, archived here in 2009</ArchiveLink>. <ArchiveLink href={sources.kava}>KAVA Game Studio’s account</ArchiveLink> also traces its separate <em>Call of Combat</em> and <em>Divided We Fall</em> projects back to the original game’s influence.
          </HistoryEntry>
        </ol>
      </GuideSection>

      <GuideSection title="See the original game">
        <p>These captures are from CoC Central’s <strong className="text-cream">Chain of Command</strong> gallery, separate from its <em>Call of Combat</em> collection.</p>
        <ul className="grid gap-3 sm:grid-cols-2">
          {screenshots.map(({ title, caption, href }) => (
            <li key={href} className="border border-cream/15 bg-black/20 p-5">
              <h3 className="font-semibold"><ArchiveLink href={href}>{title} (screenshot)</ArchiveLink></h3>
              <p className="mt-1 text-sm">{caption}</p>
            </li>
          ))}
        </ul>
        <p>Browse the <ArchiveLink href={sources.screenshots}>full screenshot gallery</ArchiveLink> or the <ArchiveLink href={sources.maps}>original maps list</ArchiveLink>, which includes Farm Fight, Combat Patrol and Hold The Line.</p>
      </GuideSection>

      <GuideSection title="Why bring it back?">
        <p>Chain Revival is a free, community-led recreation for Windows inspired by the 2AM game. Farm Fight is back, along with an order bar that lets you work one soldier at a time. The goal is to get friends back around that same small-team style of play.</p>
      </GuideSection>

      <div className="flex flex-wrap gap-3">
        <Link className="btn-signal" to="/play">Play Now</Link>
        <Link className="btn-line" to="/how-to-play">How to Play</Link>
        <Link className="btn-line" to="/contribute">Help Create the Fight</Link>
      </div>
    </FieldGuideLayout>
  )
}
