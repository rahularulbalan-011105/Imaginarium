/**
 * Google Analytics 4 for the editor.
 *
 * GA4_ID is the web stream ID ("G-…") of property 399096934, the same one as in
 * landingpage src/lib/google-ads.ts. Emptying it turns GA4 off.
 */
const GA4_ID = 'G-9GRZ2C2Z4L'

/** Load GA4 on the live site. Call once, at startup. */
export function initGA4() {
  if (!GA4_ID || !/(^|\.)constructa\.atumx\.in$/i.test(location.hostname)) return
  window.dataLayer = window.dataLayer || []
  // gtag must push the `arguments` object itself, not an array copy.
  window.gtag = function gtag() { window.dataLayer.push(arguments) }
  window.gtag('js', new Date())
  // Never the full address: it can hold the sign-in session (#cs=…) or a share token.
  window.gtag('config', GA4_ID, { page_location: location.origin + location.pathname })
  const s = document.createElement('script')
  s.async = true
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA4_ID}`
  document.head.appendChild(s)
}
