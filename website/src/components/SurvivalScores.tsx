import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'

type Details = {
  enemyKills: number; soldiersLost: number; soldiersRemaining: number;
  outcome: 'wiped_out' | 'retreated' | 'completed';
  difficulty: 'normal' | 'hard' | 'a_town' | null; durationMs: number;
}
type Best = { score: number; wave: number; details?: Details | null }
type Lifetime = {
  total_runs: number; detailed_runs: number; total_kills: number | null;
  total_soldiers_lost: number | null; wipeouts: number;
}
const detailColumns = 'enemy_kills,soldiers_lost,soldiers_remaining,outcome,difficulty,duration_ms'

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function isDetails(value: unknown): value is Details {
  if (!value || typeof value !== 'object') return false
  const d = value as Partial<Details>
  return [d.enemyKills, d.soldiersLost, d.soldiersRemaining, d.durationMs].every(nonnegative)
    && ['wiped_out', 'retreated', 'completed'].includes(d.outcome ?? '')
    && (d.outcome === 'wiped_out') === (d.soldiersRemaining === 0)
    && (d.difficulty === null || ['normal', 'hard', 'a_town'].includes(d.difficulty ?? ''))
}
function isLifetime(value: unknown): value is Lifetime {
  if (!value || typeof value !== 'object') return false
  const d = value as Partial<Lifetime>
  return nonnegative(d.total_runs) && nonnegative(d.detailed_runs) && d.detailed_runs <= d.total_runs
    && nonnegative(d.wipeouts) && d.wipeouts <= d.detailed_runs
    && (d.detailed_runs === 0 ? d.total_kills === null && d.total_soldiers_lost === null
      : nonnegative(d.total_kills) && nonnegative(d.total_soldiers_lost))
}
function parseDetails(row: Record<string, unknown>): Details | null {
  const details = { enemyKills: row.enemy_kills, soldiersLost: row.soldiers_lost,
    soldiersRemaining: row.soldiers_remaining, outcome: row.outcome,
    difficulty: row.difficulty, durationMs: row.duration_ms }
  return isDetails(details) ? details : null
}
function duration(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
function RunDetails({ details }: { details?: Details | null }) {
  if (!details) return <span className="text-xs text-slate-400">Run details not recorded</span>
  const outcome = { wiped_out: 'Wiped out', retreated: 'Retreated', completed: 'Completed' }[details.outcome]
  const difficulty = details.difficulty ? { normal: 'Normal', hard: 'Hard', a_town: 'A-town' }[details.difficulty] : 'Difficulty not recorded'
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
    <span><strong>{details.enemyKills}</strong> kills</span>
    <span><strong>{details.soldiersLost}</strong> soldiers lost</span>
    <span><strong>{details.soldiersRemaining}</strong> survivors</span>
    <span className={details.outcome === 'wiped_out' ? 'text-amber-300' : ''}>{outcome}</span>
    <span>{difficulty}</span>
    <span title="Simulation time (minutes:seconds)">{duration(details.durationMs)}</span>
  </div>
}
type PublicScore = Best & { playerId: string; displayName: string }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isBest(value: unknown): value is Best {
  if (!value || typeof value !== 'object') return false
  const best = value as Partial<Best>
  return Number.isInteger(best.score) && (best.score ?? -1) >= 0
    && Number.isInteger(best.wave) && (best.wave ?? 0) >= 1
    && (best.details == null || isDetails(best.details))
}

function isPublicScore(value: unknown): value is PublicScore {
  if (!isBest(value)) return false
  const row = value as Partial<PublicScore>
  return typeof row.playerId === 'string' && uuid.test(row.playerId)
    && typeof row.displayName === 'string'
}

type Result<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'unavailable' }

export function SurvivalScores({ userId }: { userId: string | null }) {
  const [scores, setScores] = useState<Result<PublicScore[]>>({ status: 'loading' })
  const [personal, setPersonal] = useState<{ userId: string; result: Result<Best | null> }>()
  const [lifetime, setLifetime] = useState<{ userId: string; result: Result<Lifetime | null> }>()
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let disposed = false
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), 8000)
    setScores({ status: 'loading' })
    async function load() {
      try {
        const response = await fetch('/api/survival-scores', {
          signal: controller.signal, cache: 'no-store', credentials: 'omit',
          headers: { Accept: 'application/json' },
        })
        if (!response.ok) throw new Error('Scores unavailable')
        const data: unknown = await response.json()
        if (!data || typeof data !== 'object' || !('scores' in data)
          || !Array.isArray(data.scores) || !data.scores.every(isPublicScore)) {
          throw new Error('Unexpected score list')
        }
        if (!disposed) setScores({ status: 'loaded', value: data.scores })
      } catch {
        if (!disposed) setScores({ status: 'unavailable' })
      } finally {
        clearTimeout(deadline)
      }
    }
    void load()
    return () => {
      disposed = true
      clearTimeout(deadline)
      controller.abort()
    }
  }, [revision])

  useEffect(() => {
    if (!userId) return
    let disposed = false
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), 8000)
    const id = userId
    setPersonal({ userId: id, result: { status: 'loading' } })
    setLifetime({ userId: id, result: { status: 'loading' } })
    async function load() {
      try {
        // The authenticated player's existing own-best RLS policy applies.
        let { data, error } = await supabase.from('survival_high_scores')
          .select('score,wave,' + detailColumns).eq('player_id', id).abortSignal(controller.signal).maybeSingle()
        if (error && ['42703', 'PGRST204'].includes(error.code)
          && detailColumns.split(',').some(column => error?.message.includes(column))) {
          // Preserve existing score display if the additive migration has not run yet.
          const legacy = await supabase.from('survival_high_scores').select('score,wave')
            .eq('player_id', id).abortSignal(controller.signal).maybeSingle()
          data = legacy.data as typeof data
          error = legacy.error
        }
        if (error || (data !== null && !isBest(data))) throw new Error('Personal best unavailable')
        const best = data as (Best & Record<string, unknown>) | null
        if (!disposed) setPersonal({ userId: id, result: { status: 'loaded',
          value: best ? { score: best.score, wave: best.wave, details: parseDetails(best) } : null } })
      } catch {
        if (!disposed) setPersonal({ userId: id, result: { status: 'unavailable' } })
      }
    }
    async function loadLifetime() {
      try {
        const { data, error } = await supabase.from('survival_lifetime_stats')
          .select('total_runs,detailed_runs,total_kills,total_soldiers_lost,wipeouts')
          .eq('player_id', id).abortSignal(controller.signal).maybeSingle()
        if (error || (data !== null && !isLifetime(data))) throw new Error('Lifetime stats unavailable')
        if (!disposed) setLifetime({ userId: id, result: { status: 'loaded', value: data } })
      } catch {
        if (!disposed) setLifetime({ userId: id, result: { status: 'unavailable' } })
      }
    }
    void Promise.all([load(), loadLifetime()]).finally(() => clearTimeout(deadline))
    return () => {
      disposed = true
      clearTimeout(deadline)
      controller.abort()
    }
  }, [userId, revision])

  const own = userId && personal?.userId === userId ? personal.result : undefined
  const ownLifetime = userId && lifetime?.userId === userId ? lifetime.result : undefined
  const rows = scores.status === 'loaded' ? scores.value : []
  const listedBest = rows.find(row => row.playerId === userId)
  const best = own?.status === 'loaded' ? own.value : listedBest
  return (
    <section aria-labelledby="survival-scores-title">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
        <div>
          <h2 id="survival-scores-title" className="text-2xl font-bold mb-2">Survival High Scores</h2>
          <p className="text-slate-400 text-sm max-w-2xl">
            Top 50 personal bests from completed, signed-in Survival Online runs. Guest runs are not saved.
            All difficulties share this ranking. Details below each player describe their highest-scoring run, not lifetime totals.
          </p>
        </div>
        <button type="button" onClick={() => setRevision(value => value + 1)}
          className="rounded-md bg-slate-800 border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
          disabled={scores.status === 'loading'}>
          Refresh
        </button>
      </div>
      <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-4 mb-5" aria-live="polite">
        <h3 className="text-sm font-semibold text-slate-400 mb-2">Your personal best</h3>
        {userId ? (
          best ? <><p className="text-white mb-2"><strong>{best.score.toLocaleString()}</strong> points · Wave {best.wave}</p><RunDetails details={best.details} /></>
            : own?.status === 'loaded' ? <p className="text-sm text-slate-400">No completed Survival runs yet.</p>
            : own?.status === 'unavailable' ? <p className="text-sm text-slate-400">Personal best is unavailable. Try refreshing.</p>
            : <p className="text-sm text-slate-400">Loading personal best…</p>
        ) : <p className="text-sm text-slate-400"><Link className="text-sky-400 underline" to="/login">Sign in</Link> to see your personal best.</p>}
      </div>
      {userId && <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-4 mb-5" aria-live="polite">
        <h3 className="text-sm font-semibold text-slate-400 mb-2">Your lifetime Survival stats</h3>
        {ownLifetime?.status === 'loaded' ? ownLifetime.value ? <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div><strong className="block text-xl text-white">{ownLifetime.value.total_runs.toLocaleString()}</strong> Completed runs</div>
            <div><strong className="block text-xl text-white">{ownLifetime.value.total_kills?.toLocaleString() ?? '—'}</strong> Total kills</div>
            <div><strong className="block text-xl text-white">{ownLifetime.value.total_soldiers_lost?.toLocaleString() ?? '—'}</strong> Soldiers lost</div>
            <div><strong className="block text-xl text-white">{ownLifetime.value.detailed_runs ? ownLifetime.value.wipeouts.toLocaleString() : '—'}</strong> Wipeouts</div>
          </div>
          <p className="mt-3 text-xs text-slate-400">Detailed stats recorded for {ownLifetime.value.detailed_runs.toLocaleString()} of {ownLifetime.value.total_runs.toLocaleString()} completed runs. Older runs without details still count toward completed runs.</p>
        </> : <p className="text-sm text-slate-400">No completed Survival runs yet.</p>
          : ownLifetime?.status === 'unavailable' ? <p className="text-sm text-slate-400">Lifetime stats are not available yet. Try refreshing.</p>
          : <p className="text-sm text-slate-400">Loading lifetime stats…</p>}
      </div>}
      <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl overflow-hidden" aria-live="polite">
        {scores.status === 'loading' ? <p className="p-8 text-center text-slate-400">Loading Survival scores…</p>
          : scores.status === 'unavailable' ? <p className="p-8 text-center text-slate-400">Survival scores are temporarily unavailable. Try refreshing.</p>
          : rows.length === 0 ? <p className="p-8 text-center text-slate-400">No Survival scores yet. Complete a signed-in Survival Online run to get on the board.</p>
          : (
            <table className="w-full table-fixed text-sm">
              <thead><tr className="border-b border-slate-700 text-slate-400 text-left">
                <th scope="col" className="w-10 sm:w-16 px-2 sm:px-4 py-3">#</th>
                <th scope="col" className="px-2 sm:px-4 py-3">Player</th>
                <th scope="col" className="w-24 sm:w-36 px-2 sm:px-4 py-3 text-right">Score</th>
                <th scope="col" className="w-16 sm:w-24 px-2 sm:px-4 py-3 text-right">Wave</th>
              </tr></thead>
              <tbody>
                {rows.map((row, i) => (
                  <Fragment key={row.playerId}>
                  <tr className={row.playerId === userId ? 'bg-sky-900/30' : ''}>
                    <td className="px-2 sm:px-4 py-3 text-slate-400 font-mono">{i + 1}</td>
                    <td className="px-2 sm:px-4 py-3 break-words">
                      <Link to={`/player/${row.playerId}`} className="text-sky-400 hover:underline font-medium">{row.displayName}</Link>
                      {row.playerId === userId && <span className="ml-1 text-xs text-slate-400">(You)</span>}
                    </td>
                    <td className="px-2 sm:px-4 py-3 text-white text-right tabular-nums break-words font-semibold">{row.score.toLocaleString()}</td>
                    <td className="px-2 sm:px-4 py-3 text-slate-300 text-right tabular-nums break-words">{row.wave}</td>
                  </tr>
                  <tr className={`border-b border-slate-700/50 ${row.playerId === userId ? 'bg-sky-900/30' : ''}`}>
                    <td />
                    <td colSpan={3} className="px-2 sm:px-4 pb-3"><RunDetails details={row.details} /></td>
                  </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
      </div>
      <p className="mt-3 text-xs text-slate-400">Ranked by highest score, then highest wave, then earliest completion.</p>
    </section>
  )
}
