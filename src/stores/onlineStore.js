import { create } from 'zustand'

// Online battle UI state. Everything here is a MIRROR of what the server said —
// nothing in this store is authoritative, and the UI must never compute a
// health value or a winner from it.
export const useOnlineStore = create((set) => ({
  status: 'idle',        // idle | connecting | online | offline
  room: null,            // the server's room view (players, readiness, phase)
  error: null,           // connection / action problem, in plain words
  rejected: null,        // this player's robot was refused, with the reason
  countdown: null,       // { ms, at }
  queue: null,           // { searching, position, matched, code }
  opponentGone: null,    // { playerId, graceMs } — they may still come back
  result: null,          // the authoritative result
  robots: {},            // playerId → { rev, robot }: what each player is bringing
  notice: null,          // a one-line message from the other player's side
  ping: null,
  waiting: null,         // { until } while a dropped player has time to come back

  set: (patch) => set(patch),
  reset: () => set({
    room: null, error: null, rejected: null, countdown: null,
    queue: null, opponentGone: null, result: null, robots: {}, notice: null, waiting: null,
  }),
}))
