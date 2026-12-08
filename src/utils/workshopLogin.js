// The Workshop Access login page lives in the landing/dashboard app
// (constructa-page.atumx.in/login). The editor only links to it: same app,
// same Supabase auth, nothing re-implemented here.
//
// Derived from VITE_DASHBOARD_URL so local development (dashboard on
// localhost) opens the local login page; defaults to the live one.
const DASHBOARD_URL =
  import.meta.env.VITE_DASHBOARD_URL || 'https://constructa-page.atumx.in/dashboard'

export const LOGIN_URL = (() => {
  try { return new URL('/login', DASHBOARD_URL).href } catch { return 'https://constructa-page.atumx.in/login' }
})()

/**
 * End of the trial: go to the sign-up page in this same tab. The project is saved
 * first (autosave flushed). No `next`, so a new account lands on the dashboard.
 */
export async function goToWorkshopSignup() {
  try {
    const { storageManager } = await import('../managers/StorageManager.js')
    await Promise.race([storageManager.flush(), new Promise((r) => setTimeout(r, 1500))])
  } catch { /* save failed or unavailable: still go to the sign-up page */ }
  window.location.assign(new URL('/signup', LOGIN_URL).href)
}

/** The login URL with `next` = this editor page, so log-in / sign-up comes back here. */
export function loginUrlReturningHere() {
  try {
    const u = new URL(LOGIN_URL)
    u.searchParams.set('next', window.location.origin + window.location.pathname + window.location.search)
    return u.href
  } catch { return LOGIN_URL }
}
