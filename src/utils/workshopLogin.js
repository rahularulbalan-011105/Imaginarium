// The Workshop Access login page lives in the landing/dashboard app
// (constructa-page.atumx.in/login). The editor only links to it: same app,
// same Supabase auth, nothing re-implemented here.
//
// The login page is the one VITE_DASHBOARD_URL points at (the live one by
// default; npm run dev uses the landing app's dev server, .env.development.local).
// Anywhere but the live editor (localhost, an ngrok tunnel, a preview deploy) the
// links carry `next` = this editor page, so signing in comes back here. The
// landing app only follows a `next` inside its own VITE_EDITOR_ORIGIN, so the live
// login page always returns to the live editor: test log-in with both apps local.
const DASHBOARD_URL =
  import.meta.env.VITE_DASHBOARD_URL || 'https://constructa-page.atumx.in/dashboard'

const LIVE_LOGIN = (() => {
  try { return new URL('/login', DASHBOARD_URL).href } catch { return 'https://constructa-page.atumx.in/login' }
})()

/** True on the live editor (constructa.atumx.in); false locally, on ngrok, on previews. */
export const isLiveEditor = () => {
  try { return /(^|\.)constructa\.atumx\.in$/i.test(window.location.hostname) } catch { return true }
}

const hereUrl = () => window.location.origin + window.location.pathname + window.location.search

/** `path` on the login site; with `next` back to this page when not on the live editor (or when asked). */
function loginSiteUrl(path, { returnHere = !isLiveEditor() } = {}) {
  try {
    const u = new URL(path, LIVE_LOGIN)
    if (returnHere) u.searchParams.set('next', hereUrl())
    return u.href
  } catch { return LIVE_LOGIN }
}

/** "Log in" link; off the live editor it returns to this editor page. */
export const loginUrl = () => loginSiteUrl('/login')
/** Kept for callers that read a constant; resolved once at load. */
export const LOGIN_URL = loginUrl()

/**
 * End of the trial: go to the sign-up page in this same tab. The project is saved
 * first (autosave flushed). Live, there is no `next`, so a new account lands on
 * the dashboard; anywhere else `next` brings you back to this editor.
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
