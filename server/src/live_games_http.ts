import type { IncomingMessage, ServerResponse } from "node:http";
import { LOBBY_UUID, readPublicLobbies, type PublicGame } from "./public_lobbies";

const PATH = "/api/live-games";

export async function handleLiveGamesHttp(
  req: IncomingMessage,
  res: ServerResponse,
  read: () => Promise<readonly { game: PublicGame }[]> = readPublicLobbies,
): Promise<boolean> {
  const path = req.url?.split("?")[0] ?? "";
  if (path !== PATH && !path.startsWith(`${PATH}/`)) return false;
  const send = (status: number, body: unknown, extras: Record<string,string> = {}) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extras });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "GET") {
    send(405, { error: "Method not allowed" }, { Allow: "GET" });
    return true;
  }
  const id = path === PATH ? null : path.slice(PATH.length + 1);
  if (id !== null && !LOBBY_UUID.test(id)) {
    send(404, { error: "Lobby not found" });
    return true;
  }
  try {
    const games = (await read()).map(entry => entry.game);
    if (id === null) send(200, { games });
    else {
      const game = games.find(game => game.id.toLowerCase() === id.toLowerCase());
      if (!game) send(404, { error: "Lobby not found" });
      else send(200, { game });
    }
  } catch {
    send(503, { error: "Live games temporarily unavailable" });
  }
  return true;
}
