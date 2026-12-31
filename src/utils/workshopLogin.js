// The Workshop Access login page lives in the landing/dashboard app
// (constructa-page.atumx.in/login). The editor only links to it: same app,
// same Supabase auth, nothing re-implemented here.
//
// The login page is always the one VITE_DASHBOARD_URL points at (the live one
// by default). When the editor itself runs on this machine (localhost), the
// links carry `next` = this editor page, so signing in brings you back to the
// local editor instead of the live one.
const DASHBOARD_URL =
  import.meta.env.VITE_DASHBOARD_URL || 'https://constructa-page.atumx.in/dashboard'

const LIVE_LOGIN = (() => {
  try { return new URL('/login', DASHBOARD_URL).href } catch { return 'https://constructa-page.atumx.in/login' }
})()

/** True when the editor is served from this machine (npm run dev / preview). */
export const isLocalEditor = () => {
  try { return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) } catch { return false }
}

const hereUrl = () => window.location.origin + window.location.pathname + window.location.search

/** `path` on the login site; with `next` back to this page when running locally (or when asked). */
function loginSiteUrl(path, { returnHere = isLocalEditor() } = {}) {
  try {
    const u = new URL(path, LIVE_LOGIN)
    if (returnHere) u.searchParams.set('next', hereUrl())
    return u.href
  } catch { return LIVE_LOGIN }
}

/** "Log in" link: the live login page; locally it returns to this editor. */
export const loginUrl = () => loginSiteUrl('/login')
/** Kept for callers that read a constant; resolved once at load. */
export const LOGIN_URL = loginUrl()

/**
 * End of the trial: go to the sign-up page in this same tab. The project is saved
 * first (autosave flushed). Live, there is no `next`, so a new account lands on
 * the dashboard; on localhost `next` brings you back to the local editor.
 */
export async function goToWorkshopSignup() {
  try {
    const { storageManager } = await import('../managers/StorageManager.js')
    await Promise.race([storageManager.flush(), new Promise((r) => setTimeout(r, 1500))])
  } catch { /* save failed or unavailable: still go to the sign-up page */ }
  window.location.assign(loginSiteUrl('/signup'))
}

/** The login URL with `next` = this editor page, so log-in / sign-up comes back here. */
export function loginUrlReturningHere() {
  return loginSiteUrl('/login', { returnHere: true })
}
