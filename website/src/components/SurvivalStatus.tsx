import { survivalStatusLabel } from '../lib/survival'

export function SurvivalStatus({ playerDied }: { playerDied: boolean | null | undefined }) {
  const label = survivalStatusLabel(playerDied)
  const color = label === 'KIA' ? 'text-loss' : label === 'Survived' ? 'text-win' : 'text-slate-500'
  return <span className={`font-medium ${color}`}>{label}</span>
}
