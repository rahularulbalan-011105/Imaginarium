// Who may do what in the editor. The one place this is decided.
//
//   account  signed in (a real Supabase session): everything
//   trial    ?preset=<robot> from the landing page's Try free: the guided run only;
//            running it again or choosing another robot asks for an account
//   shared   ?share= / #share= community link: ONE run, then an account
//   none     anything else (?app=1, ?project= signed out…): the editor is not
//            mounted at all, only the sign-up screen (App.jsx)
//   open     not enforced: local development, or a build without Supabase keys
//
// This runs in the visitor's browser, so it stops people, not someone with
// devtools or a fresh private window. Accounts' data is protected by the
// database rules, not by this file.
import { create } from 'zustand'
import { cloudConfigured } from '../lib/supabaseClient.js'
import { presetFromUrl } from './presets.js'

const RUNS_KEY = 'constructa:guest-runs'
// A used trial is forgotten after this long, so one student does not use up the
// trial of a shared school computer for good.
export const FORGET_MS = 12 * 60 * 60 * 1000
// A trial run at least this long was the real thing (the tutorial's 10 s watch);
// a shorter one was stopped early and may be repeated, up to TRIAL_STARTS.
export const WATCHED_MS = 10 * 1000
export const TRIAL_STARTS = 3
// If the session check hangs, decide without it.
const CHECK_TIMEOUT_MS = 10 * 1000

const hasWindow = typeof window !== 'undefined' && !!window.location
const isLocal = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)

/** What the link allows someone who is not signed in. */
export function guestModeOf(search, hash, isPreset) {
  const q = new URLSearchParams(search)
  if (q.get('share') || /[#&]share=./.test(hash || '')) return 'shared'
  if (q.has('project')) return 'none'
  return q.get('preset') && isPreset ? 'trial' : 'none'
}

/** Could this browser be signed in? (a hand-off in the link, or a stored session) */
function storedSession() {
  try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)) } catch { return false }
}
export function maySignIn() {
  return hasWindow && (/[#&]cs=/.test(window.location.hash || '') || storedSession())
}

function start() {
  if (!hasWindow || !cloudConfigured || isLocal()) return { mode: 'open', guest: 'none', checking: false }
  const guest = guestModeOf(window.location.search, window.location.hash, !!presetFromUrl())
  return { mode: guest, guest, checking: maySignIn() }
}

/** { mode, checking, wall } — wall: why the sign-up card is open, or null. */
export const useAccess = create(() => ({ ...start(), wall: null }))
const state = () => useAccess.getState()

let settled = null
const ready = new Promise((r) => { settled = r })
if (!state().checking) settled()
else setTimeout(() => resolveAccess(null), CHECK_TIMEOUT_MS)

/** Resolves once we know whether the visitor is signed in. */
export const accessReady = () => ready

/** The session check is done: `session` is the Supabase session, or null. */
export function resolveAccess(session) {
  const s = state()
  if (s.mode !== 'open') {
    if (session?.user) useAccess.setState({ mode: 'account', checking: false, wall: null })
    // Never take an open editor away from someone who is working in it: an
    // account whose token could not be refreshed stays until the next load.
    else if (s.mode !== 'account') useAccess.setState({ checking: false })
  }
  settled()
}

/** The access label on every analytics event. */
export const accessLabel = () => (state().checking ? 'checking' : state().mode)
/** On a trial or shared link without an account. */
export const isGuest = () => { const s = state(); return !s.checking && (s.mode === 'trial' || s.mode === 'shared' || s.mode === 'none') }
export const isTrial = () => !state().checking && state().mode === 'trial'
export const hasAccount = () => state().mode === 'account'

export const openWall = (why) => useAccess.setState({ wall: why })
export const closeWall = () => useAccess.setState({ wall: null })

/** True (and the sign-up card opens) when a guest tries something that needs an account. */
export function guestBlocked(why = 'build') {
  if (!isGuest()) return false
  openWall(why)
  return true
}

// ── Guest runs ───────────────────────────────────────────────────────────────
let memory = {}   // when localStorage is unavailable
function readRuns() {
  let all = memory
  try { all = JSON.parse(localStorage.getItem(RUNS_KEY) || '{}') || {} } catch { /* keep memory */ }
  const fresh = {}
  for (const k of ['trial', 'shared']) if (all[k] && Date.now() - all[k].at < FORGET_MS) fresh[k] = all[k]
  return fresh
}
function writeRun(kind, patch) {
  const all = readRuns()
  all[kind] = { starts: 0, done: false, ...all[kind], ...patch, at: Date.now() }
  memory = all
  try { localStorage.setItem(RUNS_KEY, JSON.stringify(all)) } catch { /* private mode */ }
}

/** Has this visitor used up the runs their link gives them? */
export function runsUsed() {
  const { mode } = state()
  const r = readRuns()[mode]
  if (mode === 'shared') return !!r
  if (mode === 'trial') return !!r && (r.done || r.starts >= TRIAL_STARTS)
  return mode === 'none'
}

let run = null   // the guest's run in progress: { at, coded }

/**
 * Ask to start a run. `kind` 'sim' = Simulate, 'code' = Run code. Simulate also
 * starts the robot's program, so both together are one run. False = not allowed
 * (the sign-up card is open).
 */
export function requestRun(kind) {
  if (!isGuest()) return true
  const { mode } = state()
  if (run && kind === 'code' && (!run.coded || mode === 'trial')) { run.coded = true; return true }
  if (run || runsUsed()) { openWall('run'); return false }
  run = { at: Date.now(), coded: kind === 'code' }
  writeRun(mode, { starts: (readRuns()[mode]?.starts ?? 0) + 1 })
  return true
}

/** The run in progress ended (simulation or sketch stopped). */
export function runEnded() {
  if (!run) return
  const { mode } = state()
  if (mode === 'trial' && Date.now() - run.at >= WATCHED_MS) writeRun('trial', { done: true })
  run = null
  // The shared robot has had its one run. (The trial goes on to "pick another robot".)
  if (mode === 'shared') openWall('run')
}
