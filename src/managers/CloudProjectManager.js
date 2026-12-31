// CloudProjectManager — bridges the Constructa editor to the Supabase-backed
// dashboard. It:
//   1. consumes a one-time session handoff from the URL fragment (#cs=…),
//   2. loads a project (?project=<id>) or a read-only share (?share=<token>)
//      into the scene via the existing `constructa:load-project` event,
//   3. auto-saves the editor snapshot back to Supabase (debounced, single-flight
//      so out-of-order writes can never clobber a newer version),
//   4. flushes a final save when the tab is hidden/closed,
//   5. broadcasts status via `constructa:cloud-status` for the CloudSaveBar.
//
// If Supabase env vars are absent, every entry point is a no-op — the editor
// runs exactly as before.
import { getSupabase, cloudConfigured, SUPABASE_REST, SUPABASE_APIKEY } from '../lib/supabaseClient.js'
import { buildProjectSnapshot } from '../utils/helpers.js'
import { setLoginEmail } from '../utils/utmTracking.js'
import { maySignIn, resolveAccess } from '../utils/access.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { storageManager } from './StorageManager.js'

const DASHBOARD_URL =
  import.meta.env.VITE_DASHBOARD_URL || 'https://constructa-page.atumx.in/dashboard'

// Auto-save pacing — deliberately gentle so many concurrent editors don't hammer
// the database. Wait this long after the last edit before writing…
const DEBOUNCE_MS = 3000
// …and never write more often than this, even during continuous editing.
const MIN_SAVE_GAP_MS = 5000
// On repeated failures (e.g. server 504s), back off exponentially instead of
// retrying in a tight loop — capped so we still recover promptly once it's back.
const BASE_BACKOFF_MS = 4000
const MAX_BACKOFF_MS = 60000

const S = {
  active: false,
  projectId: null,
  shareToken: null,
  readOnly: false,
  title: '',
  status: 'idle', // idle | loading | saving | saved | dirty | error | auth | readonly
  accessToken: null,
  saving: false,
  pending: false,
  lastSerialized: null,
  lastStructuralKey: '',
  lastSaveAt: 0,
  failCount: 0,
  timer: null,
  unsub: [],
  started: false,
  ready: false,   // true once the loaded project is in the stores + baseline taken
}

// Read once at load: the session fragment is wiped from the URL soon after.
const OPENED_SIGNED_IN = (() => {
  if (typeof window === 'undefined') return false
  const p = new URLSearchParams(window.location.search)
  return p.has('project') || /[#&]cs=/.test(window.location.hash || '')
})()

/**
 * Did a logged-in user open the editor? (a dashboard project or a session handoff)
 * For what the UI shows only, never for access.
 */
export function openedSignedIn() {
  return OPENED_SIGNED_IN
}

/** Is the editor currently in dashboard/cloud mode? (project or share in the URL) */
export function isCloudMode() {
  if (typeof window === 'undefined') return false
  const p = new URLSearchParams(window.location.search)
  return p.has('project') || p.has('share')
}

function setStatus(status, extra = {}) {
  S.status = status
  window.dispatchEvent(
    new CustomEvent('constructa:cloud-status', {
      detail: { status, title: S.title, readOnly: S.readOnly, ...extra },
    }),
  )
}

// ── Boot ──────────────────────────────────────────────────────────────────────

// The editor mounts only once the visitor may use it, so a project must not be
// handed over before its listener (Header) is there.
let mounted = null
const editorMounted = new Promise((r) => { mounted = r })
export const markEditorMounted = () => mounted()

export async function initCloudSync() {
  if (S.started) return
  S.started = true
  // The SDK is only needed for a cloud project / share, or to check a session.
  if (!cloudConfigured || (!isCloudMode() && !maySignIn())) { resolveAccess(null); return }

  const supabase = await getSupabase().catch((e) => { console.warn('[cloud] SDK failed to load:', e?.message ?? e); return null })
  if (!supabase) { resolveAccess(null); return }
  if (isCloudMode()) { S.active = true; setStatus('loading') }

  // 1) Session handoff from the fragment, then wipe it from the URL/history.
  await consumeSessionHandoff(supabase)

  // Keep a synchronous copy of the access token for keepalive flush on unload,
  // and tag analytics with the logged-in email so their workshop work is recorded.
  let session = null
  try {
    session = (await supabase.auth.getSession()).data.session
    S.accessToken = session?.access_token ?? null
  } catch { /* ignore */ }
  resolveAccess(session)      // before the email: that sends the queued events, labelled
  if (session?.user?.email) setLoginEmail(session.user.email)
  supabase.auth.onAuthStateChange((_e, session) => {
    S.accessToken = session?.access_token ?? null
    if (session?.user?.email) { resolveAccess(session); setLoginEmail(session.user.email) }
  })
  if (!isCloudMode()) return

  const params = new URLSearchParams(window.location.search)
  S.projectId = params.get('project')
  S.shareToken = params.get('share')
  S.readOnly = params.get('ro') === '1' || Boolean(S.shareToken)

  await editorMounted
  if (S.shareToken) {
    await loadShared(supabase, S.shareToken)
  } else if (S.projectId) {
    await loadProject(supabase, S.projectId)
  }
}

async function consumeSessionHandoff(supabase) {
  const hash = window.location.hash || ''
  const m = /[#&]cs=([^&]+)/.exec(hash)
  if (!m) return
  try {
    const decoded = JSON.parse(atob(decodeURIComponent(m[1])))
    if (decoded?.at && decoded?.rt) {
      await supabase.auth.setSession({ access_token: decoded.at, refresh_token: decoded.rt })
    }
  } catch (e) {
    console.warn('[cloud] session handoff failed:', e?.message ?? e)
  } finally {
    // Strip the fragment so the tokens never linger in the address bar / history.
    const clean = window.location.pathname + window.location.search
    window.history.replaceState(null, '', clean)
  }
}

// ── Loading ─────────────────────────────────────────────────────────────────

// Load the stored snapshot into the editor and resolve once the stores hold it.
// The save baseline is then taken from the EDITOR'S OWN re-serialisation, not the
// raw row: loading normalises a project (default physics/robots/settings keys,
// name, attached-part positions…), so comparing against the raw row made merely
// opening a robot look like an edit — and bumped "Edited N ago" on the dashboard.
function applyContent(content, rowId) {
  const raw = content && typeof content === 'object' ? content : null
  // A valid snapshot has an `objects` array; dispatch even when empty (fresh canvas).
  const snap = raw && Array.isArray(raw.objects) ? raw : { version: '1.1', objects: [] }
  // Dashboard-created robots have no projectId; without one the editor mints a fresh
  // random uuid on EVERY open, which the server rightly sees as a content change.
  // The cloud row id is stable, so use it.
  const detail = !snap.projectId && rowId ? { ...snap, projectId: rowId } : snap
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('constructa:project-applied', done)
      // Let the viewport build the meshes (attached parts report world positions
      // from them) before fingerprinting. setTimeout, not rAF: rAF never fires in
      // a background tab.
      setTimeout(() => {
        S.lastSerialized = fingerprint(currentSnapshot())
        S.ready = true
        resolve()
      }, 50)
    }
    window.addEventListener('constructa:project-applied', done)
    window.dispatchEvent(new CustomEvent('constructa:load-project', { detail }))
  })
}

async function loadProject(supabase, id) {
  try {
    const { data, error } = await supabase.from('projects').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    if (!data) {
      // RLS filtered it out, or the handoff didn't land → not signed in for this project.
      setStatus('auth')
      return
    }
    S.title = data.title || 'Untitled robot'
    // Wait for the load to land BEFORE subscribing to the stores — otherwise the
    // load itself (async, after the GLBs) looks like a structural edit and saves.
    await applyContent(data.content, id)
    if (S.readOnly) {
      setStatus('readonly')
    } else {
      startAutoSave()
      setStatus('saved')
    }
  } catch (e) {
    console.warn('[cloud] loadProject failed:', e?.message ?? e)
    setStatus('error')
  }
}

async function loadShared(supabase, token) {
  try {
    const { data, error } = await supabase.rpc('get_shared_project', { share_token: token })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    if (!row) {
      setStatus('error', { message: 'This share link is invalid or expired.' })
      return
    }
    S.title = row.title || 'Shared robot'
    S.readOnly = true
    await applyContent(row.content)
    setStatus('readonly')
  } catch (e) {
    console.warn('[cloud] loadShared failed:', e?.message ?? e)
    setStatus('error')
  }
}

// ── Auto-save ─────────────────────────────────────────────────────────────────

// A cheap "structural" fingerprint: object COUNT, wire count, attachment count,
// and code length. It changes when you add/remove an object, wire, attach a part,
// or edit code — but NOT when you merely drag/rotate/scale/recolour something.
function structuralKey() {
  const s = useSceneStore.getState()
  const e = useElectronicsStore.getState()
  return [
    s.objects.length,
    Object.keys(e.connections ?? {}).length,   // connections is an id→wire MAP (.length was always undefined → wiring edits never saved)
    Object.keys(e.attachments || {}).length,
    (e.code || '').length,
  ].join(':')
}

function startAutoSave() {
  if (S.readOnly) return
  S.lastStructuralKey = structuralKey()
  // Only auto-save on STRUCTURAL changes (add/remove object, wiring, attach/detach,
  // code edit) — not on every drag/rotate/colour tweak. That slashes how often we
  // write. Fine-grained edits (moves, colours, renames) are still persisted by the
  // full-snapshot flush on tab-hide / close / "Back to Dashboard".
  const onChange = () => {
    const key = structuralKey()
    if (key === S.lastStructuralKey) return
    S.lastStructuralKey = key
    scheduleSave()
  }
  S.unsub.push(useSceneStore.subscribe(onChange))
  S.unsub.push(useElectronicsStore.subscribe(onChange))
  window.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', onHide)
}

function scheduleSave() {
  if (S.readOnly || !S.projectId) return
  if (S.status !== 'saving') setStatus('dirty')
  clearTimeout(S.timer)
  // Exponential backoff while failing, and never sooner than MIN_SAVE_GAP_MS
  // after the previous write — so a burst of edits (or a down server) can't turn
  // into a flood of requests.
  const backoff = S.failCount > 0
    ? Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (S.failCount - 1))
    : 0
  const sinceLast = performance.now() - S.lastSaveAt
  const wait = Math.max(DEBOUNCE_MS + backoff, MIN_SAVE_GAP_MS - sinceLast, 0)
  S.timer = setTimeout(runSave, wait)
}

function currentSnapshot() {
  return buildProjectSnapshot(useSceneStore.getState(), useElectronicsStore.getState())
}

function safeSerialize(o) {
  try {
    return JSON.stringify(o)
  } catch {
    return null
  }
}

// Comparison key for "did anything change?". buildProjectSnapshot stamps fresh
// `created`/`modified` times on every call, so they must be left out — otherwise
// two snapshots of an untouched robot never match and every tab-hide writes.
function fingerprint(snap) {
  if (!snap || typeof snap !== 'object') return safeSerialize(snap)
  const { created: _c, modified: _m, ...rest } = snap
  return safeSerialize(rest)
}

function snapIsEmpty(snap) {
  return !snap || !Array.isArray(snap.objects) || snap.objects.length === 0
}

// Did the last thing we persisted actually contain objects? Used to refuse an
// empty-scene overwrite (a transient wipe should never clobber a real project).
function prevHadObjects() {
  try {
    const prev = JSON.parse(S.lastSerialized || '{}')
    return Array.isArray(prev.objects) && prev.objects.length > 0
  } catch {
    return false
  }
}

// Single-flight with a trailing re-run: only ever ONE update is in flight, and
// if changes arrive while it's running we save again afterwards with the latest
// snapshot. This makes an out-of-order overwrite impossible — the last write wins.
async function runSave() {
  if (S.readOnly || !S.projectId || !S.ready) return
  if (S.saving) {
    S.pending = true
    return
  }
  const snap = currentSnapshot()
  const serialized = fingerprint(snap)
  if (serialized && serialized === S.lastSerialized) {
    setStatus('saved')
    return
  }

  // SAFETY: never overwrite a project that had content with a suddenly-empty scene.
  // (Guards against a transient/half-loaded scene wiping good data.)
  if (snapIsEmpty(snap) && prevHadObjects()) {
    console.warn('[cloud] refused to overwrite a non-empty project with an empty scene')
    return
  }

  S.saving = true
  setStatus('saving')
  const supabase = await getSupabase()
  try {
    // .select('id') lets us CONFIRM the write actually applied. A 504/timeout throws
    // here; an RLS/permission miss returns 0 rows — both must count as failures so we
    // never think we saved when we didn't.
    const { data, error } = await supabase
      .from('projects')
      .update({ content: snap })
      .eq('id', S.projectId)
      .select('id')
    if (error) throw error
    if (!data || data.length === 0) throw new Error('save did not persist (0 rows updated)')
    S.lastSerialized = serialized
    S.failCount = 0
    setStatus('saved')
  } catch (e) {
    console.warn('[cloud] save failed:', e?.message ?? e)
    S.failCount++
    setStatus('error')
  } finally {
    S.saving = false
    S.lastSaveAt = performance.now()
    if (S.pending) {
      S.pending = false
      scheduleSave()
    } else if (S.failCount > 0) {
      // The failed write still holds unsaved changes — retry later with backoff
      // (scheduleSave computes the delay), never in a tight loop.
      scheduleSave()
    }
  }
}

/** Force a save now (used by the "Retry" button). */
export function retrySave() {
  clearTimeout(S.timer)
  runSave()
}

/** Manual save — writes the full current state (incl. moves/colours) immediately. */
export function saveNow() {
  if (S.readOnly || !S.projectId) return
  clearTimeout(S.timer)
  runSave()
}

/** True while the editor is in an editable cloud project (for the Save button). */
export function canSave() {
  return S.active && !S.readOnly && !!S.projectId
}

function onHide(e) {
  if (document.visibilityState === 'hidden' || e?.type === 'pagehide') flushKeepalive()
}

// Best-effort synchronous save when the tab is closing. Uses fetch keepalive so
// the request survives page teardown (sendBeacon can't send a PATCH with auth).
function flushKeepalive() {
  if (S.readOnly || !S.projectId || !S.ready || !SUPABASE_REST || !S.accessToken) return
  const snap = currentSnapshot()
  const serialized = fingerprint(snap)
  if (serialized && serialized === S.lastSerialized) return
  // Same safety net as runSave: don't let a teardown flush wipe a real project.
  if (snapIsEmpty(snap) && prevHadObjects()) return
  try {
    fetch(`${SUPABASE_REST}/projects?id=eq.${S.projectId}`, {
      method: 'PATCH',
      keepalive: true,
      headers: {
        apikey: SUPABASE_APIKEY,
        Authorization: `Bearer ${S.accessToken}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ content: snap }),
    })
    S.lastSerialized = serialized
  } catch { /* nothing more we can do during unload */ }
}

// ── Navigation ────────────────────────────────────────────────────────────────

/** Save, then go to the dashboard (the logo and the "Dashboard" button). */
let leaving = false
export async function backToDashboard() {
  if (leaving) return
  leaving = true
  clearTimeout(S.timer)
  // A normal save first: the keepalive one on page unload is limited to 64 KB,
  // too small for most robots. Never hold the user up for more than 4 s.
  const save = async () => {
    while (S.saving) await new Promise((r) => setTimeout(r, 100))
    await Promise.allSettled([runSave(), storageManager.flush()])
  }
  await Promise.race([save(), new Promise((r) => setTimeout(r, 4000))])
  leaving = false   // the page may be restored by the Back button
  window.location.href = DASHBOARD_URL
}

export function getCloudState() {
  return { active: S.active, status: S.status, title: S.title, readOnly: S.readOnly }
}
