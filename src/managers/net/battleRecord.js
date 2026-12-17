// Win / loss counts for friend battles, taken from the server's results only.
//   room  — this player against this friend in this room (kept for this tab)
//   total — every friend battle played in this browser
// Both screens get the same results, so their room scores mirror each other.

const TOTAL = 'constructa.battleRecord'
const ROOM = 'constructa.roomScore.'
const EMPTY = { wins: 0, losses: 0, draws: 0 }

const store = (kind) => { try { return globalThis[kind] || null } catch { return null } }
const read = (kind, key) => { try { return JSON.parse(store(kind)?.getItem(key)) || {} } catch { return {} } }
const write = (kind, key, v) => { try { store(kind)?.setItem(key, JSON.stringify(v)) } catch { /* private mode */ } }
const counts = (v) => ({ wins: v.wins || 0, losses: v.losses || 0, draws: v.draws || 0 })
const roomKey = (code, themId) => `${ROOM}${code}.${themId}`

export const totalRecord = () => counts(read('localStorage', TOTAL))
export const roomScore = (code, themId) => (code && themId ? counts(read('sessionStorage', roomKey(code, themId))) : { ...EMPTY })

/** Count one finished match, once: a reconnect may be told the result again. */
export function recordResult(result, { me, them, code }) {
  if (!result?.match || !me) return
  const which = result.winner == null ? 'draws' : result.winner === me ? 'wins' : 'losses'
  const id = `${result.match}:${me}`
  const total = read('localStorage', TOTAL)
  if (total.seen?.includes(id)) return
  write('localStorage', TOTAL, { ...counts(total), [which]: (total[which] || 0) + 1, seen: [...(total.seen || []), id].slice(-20) })
  if (!code || !them) return
  const room = roomScore(code, them)
  write('sessionStorage', roomKey(code, them), { ...room, [which]: room[which] + 1 })
}
