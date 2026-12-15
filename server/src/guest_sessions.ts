import { randomBytes, randomUUID } from "node:crypto";

export const GUEST_PLAY_ENABLED = process.env.ALLOW_GUEST_PLAY === "1";

interface GuestIdentity {
  readonly id: string;
  readonly name: string;
  readonly token: string;
  readonly source: string;
  expiresAt: number;
}

// Opaque process-local credentials; no Supabase user or profile is created.
export class GuestSessions {
  private readonly sessions = new Map<string, GuestIdentity>();
  private readonly names = new Set<string>();
  constructor(private readonly now = Date.now, private readonly enabled = GUEST_PLAY_ENABLED) {}

  issue(source: string): GuestIdentity | null {
    if (!this.enabled) return null;
    const now = this.now();
    let sourceCount = 0;
    for (const [token, guest] of this.sessions) {
      if (guest.expiresAt <= now) {
        this.sessions.delete(token);
        this.names.delete(guest.name);
      } else if (guest.source === source) sourceCount++;
    }
    if (this.sessions.size >= 256 || sourceCount >= 16) return null;
    let name: string;
    do {
      name = "Guest-" + randomBytes(3).toString("hex").toUpperCase();
    } while (this.names.has(name));
    const identity = { id: "guest:" + randomUUID(), name, token: randomBytes(32).toString("hex"),
      source, expiresAt: now + 2 * 60 * 60 * 1000 };
    this.sessions.set(identity.token, identity);
    this.names.add(identity.name);
    return identity;
  }

  verify(token: unknown): GuestIdentity | null {
    if (!this.enabled || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
    const guest = this.sessions.get(token);
    if (!guest || guest.expiresAt <= this.now()) return null;
    guest.expiresAt = this.now() + 2 * 60 * 60 * 1000;
    return guest;
  }
}

export const guestSessions = new GuestSessions();
