import { Link } from 'react-router-dom'
import { FieldGuideLayout, GuideSection } from '../components/FieldGuideLayout'
import { DISCORD_URL } from '../lib/brand'

const repository = 'https://github.com/dukesgamelab/chain-revival'

export function Contribute() {
  return (
    <FieldGuideLayout
      eyebrow="Contribute"
      title="Help Create the Fight"
      intro="Want to help build Chain Revival? Pick a small task, try the game, and tell us what you’d like to work on."
    >
      <GuideSection title="Ways to help">
        <ul className="list-disc space-y-3 pl-5">
          <li><strong className="text-cream">Game client:</strong> Improve the Godot UI or make a confusing order or control easier to use.</li>
          <li><strong className="text-cream">Multiplayer:</strong> Help test the TypeScript server, with a focus on lobby transitions, reconnects, and match results.</li>
          <li><strong className="text-cream">Website and guides:</strong> Improve instructions, test the download and first-match flow, or contribute clear screenshots.</li>
        </ul>
      </GuideSection>
      <GuideSection title="A first task">
        <p>Install the <Link className="underline underline-offset-4 hover:text-cream" to="/play#windows-download">Windows beta</Link>, try to start a match, and note the build version, the steps you took, and where you got stuck. A screenshot of the issue helps. Share the report in Discord or check the public GitHub issues before starting a code change.</p>
      </GuideSection>
      <div className="flex flex-wrap gap-3">
        <a className="btn-signal" href={DISCORD_URL} target="_blank" rel="noreferrer">Introduce yourself on Discord</a>
        <a className="btn-line" href={`${repository}/issues`}>Browse GitHub issues</a>
        <Link className="btn-line" to="/history">Project history</Link>
      </div>
    </FieldGuideLayout>
  )
}
