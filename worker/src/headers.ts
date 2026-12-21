// Security headers on every answer, and who may cache what.

/** The app: only our own scripts. Styles inline are allowed (the UI library injects them). */
const CSP_APP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:", // Vite inlines the smallest font files
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

/** The login page: our script plus Google's sign-in button, nothing else. */
const CSP_LOGIN = [
  "default-src 'none'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  // Google's button sets inline styles on this page; scripts stay strictly limited.
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  'frame-src https://accounts.google.com/gsi/',
  "connect-src 'self' https://accounts.google.com/gsi/",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

export function addSecurityHeaders(res: Response, url: URL): Response {
  const out = new Response(res.body, res) // responses from the static files are read-only
  const h = out.headers
  const login = url.pathname === '/auth/login'
  h.set('Content-Security-Policy', login ? CSP_LOGIN : CSP_APP)
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('X-Frame-Options', 'DENY')
  h.set('Referrer-Policy', 'no-referrer')
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  h.set('Cross-Origin-Opener-Policy', login ? 'same-origin-allow-popups' : 'same-origin') // Google's popup
  h.set('Cross-Origin-Resource-Policy', 'same-origin')
  if (url.protocol === 'https:') h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  // Nothing behind the login may sit in a shared cache; login and account answers in no cache at all.
  if (url.pathname.startsWith('/auth/')) h.set('Cache-Control', 'no-store')
  else if (url.pathname.startsWith('/assets/') && out.ok) h.set('Cache-Control', 'private, max-age=31536000, immutable')
  else h.set('Cache-Control', 'private, no-cache')
  return out
}
