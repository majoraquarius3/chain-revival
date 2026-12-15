import { supabase } from './supabase'

/**
 * Totals from matches whose player_died is true or false.
 * known is that match count. kills is the sum of match_history.kills on those rows.
 */
export interface CareerSurvival {
  kills: number
  deaths: number
  survived: number
  known: number
}

export function formatKillsPerGame(totalKills: number, gamesPlayed: number): string {
  if (gamesPlayed <= 0) return '—'
  const perGame = totalKills / gamesPlayed
  return Number.isInteger(perGame) ? String(perGame) : perGame.toFixed(1)
}

export function formatDeaths(stats: CareerSurvival | undefined): string {
  if (!stats || stats.known <= 0) return '—'
  return String(stats.deaths)
}

export function formatSurvivalPercent(stats: CareerSurvival | undefined): string {
  if (!stats || stats.known <= 0) return '—'
  return `${Math.round((stats.survived / stats.known) * 100)}%`
}

/** Chain of Command efficiency: kills / (games + 4 × deaths), truncated to two decimals. */
export function formatEfficiency(stats: CareerSurvival | undefined): string {
  if (!stats || stats.known <= 0) return '—'
  const denominator = stats.known + 4 * stats.deaths
  if (denominator <= 0) return '—'
  const truncated = Math.trunc((stats.kills / denominator) * 100) / 100
  return truncated.toFixed(2)
}

export function survivalStatusLabel(playerDied: boolean | null | undefined): 'KIA' | 'Survived' | '—' {
  if (playerDied === true) return 'KIA'
  if (playerDied === false) return 'Survived'
  return '—'
}

const CAREER_PAGE_SIZE = 1000

/**
 * Kills, games, and deaths for matches with a known player_died.
 * player_survival_stats counts deaths but does not sum kills, so it cannot
 * supply this formula. Pages walk the full known-outcome history past the
 * API row cap. A failed read returns no career rows and leaves the other stats up.
 */
export async function fetchCareerSurvival(playerIds: string[]): Promise<Record<string, CareerSurvival>> {
  const unique = [...new Set(playerIds)]
  const stats: Record<string, CareerSurvival> = {}
  if (unique.length === 0) return stats

  try {
    let from = 0
    for (;;) {
      const { data, error } = await supabase
        .from('match_history')
        .select('player_id,kills,player_died')
        .in('player_id', unique)
        .not('player_died', 'is', null)
        .order('id', { ascending: true })
        .range(from, from + CAREER_PAGE_SIZE - 1)

      if (error || !data) return {}

      for (const row of data) {
        const current = stats[row.player_id] ?? { kills: 0, deaths: 0, survived: 0, known: 0 }
        current.kills += Number(row.kills ?? 0)
        current.known += 1
        if (row.player_died === true) current.deaths += 1
        else current.survived += 1
        stats[row.player_id] = current
      }

      if (data.length < CAREER_PAGE_SIZE) break
      from += CAREER_PAGE_SIZE
    }
  } catch {
    return {}
  }

  return stats
}
