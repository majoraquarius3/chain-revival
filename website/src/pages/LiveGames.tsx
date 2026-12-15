import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

type LiveGame = {
  id: string
  name: string
  mapId: string
  teamSize: number
  roomNumber: number
  players: number
  maxPlayers: number
  status: 'waiting' | 'in_progress'
  joinable: boolean
}

const lobbyIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const mapNames: Record<string, string> = {
  ff_farm: 'Farm Fight',
  TheFortress: 'The Fortress',
  crossroads: 'Crossroads',
  grand_battle: 'Grand Battle',
  three_fields: 'Three Fields',
  twin_ridges: 'Twin Ridges',
}

function isGame(input: unknown): input is LiveGame {
  if (!input || typeof input !== 'object') return false
  const game = input as Partial<LiveGame>
  return typeof game.id === 'string' && lobbyIdPattern.test(game.id)
    && typeof game.name === 'string' && typeof game.mapId === 'string'
    && Number.isInteger(game.roomNumber) && (game.roomNumber ?? 0) > 0
    && Number.isInteger(game.teamSize) && (game.teamSize ?? 0) > 0
    && Number.isInteger(game.players) && (game.players ?? -1) >= 0
    && Number.isInteger(game.maxPlayers) && (game.maxPlayers ?? 0) > 0
    && (game.status === 'waiting' || game.status === 'in_progress')
    && typeof game.joinable === 'boolean'
}

function canJoin(game: LiveGame) {
  return game.joinable && game.status === 'waiting' && game.players < game.maxPlayers
}

type RequestResult<T> =
  | { status: 'loaded'; value: T }
  | { status: 'not_found' }
  | { status: 'unavailable' }

function useLiveRequest<T>(path: string | null, parse: (data: unknown) => T, allowNotFound = false) {
  const [state, setState] = useState<{ path: string; result: RequestResult<T> }>()

  useEffect(() => {
    if (!path) return
    let disposed = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    let cancelRequest: (() => void) | undefined
    async function refresh(requestPath: string) {
      const controller = new AbortController()
      const deadline = setTimeout(() => controller.abort(), 8_000)
      cancelRequest = () => {
        clearTimeout(deadline)
        controller.abort()
      }
      try {
        const response = await fetch(requestPath, { signal: controller.signal, cache: 'no-store', headers: { Accept: 'application/json' } })
        if (!disposed) {
          if (response.status === 404 && allowNotFound && response.headers.get('content-type')?.startsWith('application/json')) {
            setState({ path: requestPath, result: { status: 'not_found' } })
          } else if (!response.ok) {
            setState({ path: requestPath, result: { status: 'unavailable' } })
          } else {
            const value = parse(await response.json())
            if (!disposed) setState({ path: requestPath, result: { status: 'loaded', value } })
          }
        }
      } catch {
        if (!disposed) setState({ path: requestPath, result: { status: 'unavailable' } })
      } finally {
        clearTimeout(deadline)
        cancelRequest = undefined
        if (!disposed) timeout = setTimeout(() => void refresh(requestPath), 15_000)
      }
    }
    void refresh(path)
    return () => {
      disposed = true
      clearTimeout(timeout)
      cancelRequest?.()
    }
  }, [path, parse, allowNotFound])

  return state?.path === path ? state.result : undefined
}

function parseList(data: unknown) {
  if (typeof data !== 'object' || data === null || !('games' in data)
    || !Array.isArray(data.games) || !data.games.every(isGame)) {
    throw new Error('Unexpected lobby list')
  }
  return data.games
}

function parseGame(data: unknown) {
  if (typeof data !== 'object' || data === null || !('game' in data) || !isGame(data.game)) {
    throw new Error('Unexpected lobby details')
  }
  return data.game
}

const heading = 'font-display text-5xl uppercase leading-[0.9] text-cream sm:text-7xl'
const container = 'mx-auto max-w-[1040px] px-6 py-14 sm:py-20 lg:px-10'

export function LiveGames() {
  const state = useLiveRequest('/api/live-games', parseList)
  const games = state?.status === 'loaded' ? state.value : []
  const open = games.filter(canJoin)
  const active = games.filter(game => !canJoin(game))
  return (
    <div className={container}>
      <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-olive">Matchmaking</p>
      <h1 className={heading}>Live Games</h1>
      <p className="mt-5 max-w-2xl leading-relaxed text-mist">
        Find an open room for Chain Revival on Windows or see which public matches are already underway.
        Private games are not listed.
      </p>
      <div aria-live="polite">
        {!state && <p className="mt-10 text-mist">Checking public games…</p>}
        {state?.status === 'unavailable' && <p className="mt-10 text-mist">Lobby status is unavailable right now. Try the in-game Multiplayer menu.</p>}
        {state?.status === 'loaded' && games.length === 0 && (
          <p className="mt-10 border border-cream/15 bg-black/20 p-5 text-mist">No public games right now. Open Multiplayer in Chain Revival to host one.</p>
        )}
      </div>
      <GameList title="Open lobbies" games={open} />
      <GameList title="In progress or full" games={active} />
    </div>
  )
}

function GameList({ title, games }: { title: string; games: LiveGame[] }) {
  if (!games.length) return null
  return (
    <section className="mt-10">
      <h2 className="font-display text-3xl uppercase text-cream">{title}</h2>
      <ul className="mt-3 divide-y divide-cream/10 border border-cream/15 bg-black/20">
        {games.map(game => (
          <li key={game.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <h3 className="wrap-break-word font-semibold text-cream">{game.name || `Room ${game.roomNumber}`}</h3>
              <p className="mt-1 text-sm text-mist">
                Room {game.roomNumber} · {mapNames[game.mapId] ?? game.mapId} · {game.teamSize}v{game.teamSize} · {game.players}/{game.maxPlayers} players
              </p>
            </div>
            {canJoin(game)
              ? <Link className="btn-signal" to={`/join/${game.id}`}>Join Game</Link>
              : <span className="text-sm text-mist">{game.status === 'in_progress' ? 'In progress' : 'Full'}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function JoinLobby() {
  const { lobbyId = '' } = useParams()
  const path = lobbyIdPattern.test(lobbyId) ? `/api/live-games/${lobbyId.toLowerCase()}` : null
  const state = useLiveRequest(path, parseGame, true)
  const game = state?.status === 'loaded' ? state.value : undefined
  const joinable = game && canJoin(game)
  return (
    <div className={container}>
      <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-olive">Matchmaking</p>
      <h1 className={heading}>Join Lobby</h1>
      <div className="mt-6 leading-relaxed text-mist" aria-live="polite">
        {path && !state && <p>Checking whether this room still has a seat…</p>}
        {state?.status === 'unavailable' && <p>Could not check this room right now. Check Live Games or use the in-game Multiplayer menu.</p>}
        {(!path || state?.status === 'not_found' || (game && !joinable)) && (
          <p>This lobby is no longer open. Check Live Games for another room.</p>
        )}
        {joinable && (
          <>
            <p><strong className="text-cream">{game.name || `Room ${game.roomNumber}`}</strong> is open: {game.players}/{game.maxPlayers} players.</p>
            <a className="btn-signal mt-5 inline-flex" href={`chainrevival://join/${game.id}`}>Open Chain Revival</a>
            <p className="mt-3 text-sm">If Windows doesn’t open the game, select <strong>Enable Windows Join Links</strong> in the game’s Settings. You can also join manually.</p>
            <p className="mt-2">For manual join, open Chain Revival on Windows, sign in, select <strong>Multiplayer</strong>, and choose <strong>Join Room</strong> for room {game.roomNumber}.</p>
            <LobbyCode key={game.id} roomNumber={game.roomNumber} />
          </>
        )}
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link className="btn-line" to="/live-games">See Live Games</Link>
        <Link className="btn-line" to="/play#windows-download">Download the beta</Link>
      </div>
    </div>
  )
}

function LobbyCode({ roomNumber }: { roomNumber: number }) {
  const [notice, setNotice] = useState('')
  const code = String(roomNumber)
  return (
    <div className="mt-5 flex flex-wrap items-center gap-3">
      <span className="text-sm">Lobby code: <code className="select-all text-cream">{code}</code></span>
      <button type="button" className="btn-line" onClick={async () => {
        try {
          await navigator.clipboard.writeText(code)
          setNotice('Copied.')
        } catch {
          setNotice('Select the code to copy it manually.')
        }
      }}>Copy lobby code</button>
      <span role="status" className="text-sm">{notice}</span>
    </div>
  )
}
