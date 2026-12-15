import {
  type LocalMatch, parseFaceIntent, parseFireAtIntent, parseFireControlIntent, parseGrenadeIntent,
  parseMoveIntent, parsePositionIntent,
} from "./match";

export function handlePrivateMatchCommand(match: LocalMatch, clientId: string, message: Record<string, unknown>): void {
  if (message.matchId !== match.matchId) return;
  switch (message.type) {
    case "move_command": {
      const intent = parseMoveIntent(message);
      if (intent) match.handleMove(clientId, intent);
      break;
    }
    case "face_command": {
      const intent = parseFaceIntent(message);
      if (intent) match.handleFace(clientId, intent);
      break;
    }
    case "position_command": {
      const intent = parsePositionIntent(message);
      if (intent) match.handlePosition(clientId, intent);
      break;
    }
    case "fire_control_command": {
      const intent = parseFireControlIntent(message);
      if (intent) match.handleFireControl(clientId, intent);
      break;
    }
    case "fire_at_command": {
      const intent = parseFireAtIntent(message);
      if (intent) match.handleFireAt(clientId, intent);
      break;
    }
    case "grenade_command": {
      const intent = parseGrenadeIntent(message);
      if (intent) match.handleGrenade(clientId, intent);
      break;
    }
  }
}
