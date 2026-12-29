import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'

type Best = { score: number; wave: number }
type PublicScore = Best & { playerId: string; displayName: string }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isBest(value: unknown): value is Best {
  if (!value || typeof value !== 'object') return false
  const best = value as Partial<Best>
  return Number.isInteger(best.score) && (best.score ?? -1) >= 0
    && Number.isInteger(best.wave) && (best.wave ?? 0) >= 1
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
    async function load() {
      try {
        // The authenticated player's existing own-best RLS policy applies.
        const { data, error } = await supabase.from('survival_high_scores')
          .select('score,wave').eq('player_id', id).abortSignal(controller.signal).maybeSingle()
        if (error || (data !== null && !isBest(data))) throw new Error('Personal best unavailable')
        if (!disposed) setPersonal({ userId: id, result: { status: 'loaded', value: data } })
      } catch {
        if (!disposed) setPersonal({ userId: id, result: { status: 'unavailable' } })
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
  }, [userId, revision])

  const own = userId && personal?.userId === userId ? personal.result : undefined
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
            Scores include all difficulties; individual difficulty is not recorded yet.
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
          best ? <p className="text-white"><strong>{best.score.toLocaleString()}</strong> points · Wave {best.wave}</p>
            : own?.status === 'loaded' ? <p className="text-sm text-slate-400">No completed Survival runs yet.</p>
            : own?.status === 'unavailable' ? <p className="text-sm text-slate-400">Personal best is unavailable. Try refreshing.</p>
            : <p className="text-sm text-slate-400">Loading personal best…</p>
        ) : <p className="text-sm text-slate-400"><Link className="text-sky-400 underline" to="/login">Sign in</Link> to see your personal best.</p>}
      </div>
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
                  <tr key={row.playerId} className={`border-b border-slate-800 ${row.playerId === userId ? 'bg-sky-900/30' : ''}`}>
                    <td className="px-2 sm:px-4 py-3 text-slate-400 font-mono">{i + 1}</td>
                    <td className="px-2 sm:px-4 py-3 break-words">
                      <Link to={`/player/${row.playerId}`} className="text-sky-400 hover:underline font-medium">{row.displayName}</Link>
                      {row.playerId === userId && <span className="ml-1 text-xs text-slate-400">(You)</span>}
                    </td>
                    <td className="px-2 sm:px-4 py-3 text-white text-right tabular-nums break-words font-semibold">{row.score.toLocaleString()}</td>
                    <td className="px-2 sm:px-4 py-3 text-slate-300 text-right tabular-nums break-words">{row.wave}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      <p className="mt-3 text-xs text-slate-400">Ranked by highest score, then highest wave, then earliest completion.</p>
    </section>
  )
}
