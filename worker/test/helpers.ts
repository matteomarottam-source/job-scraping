// A fake Google: its own key pair signs ID tokens, and the app is built to trust only that key.
// The real Google keys are never used in tests.
import { env } from 'cloudflare:test'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { createApp } from '../src/app'
import type { Env } from '../src/env'

export const ORIGIN = 'https://jobhunt.test'
export const CLIENT_ID = 'jobhunt-test.apps.googleusercontent.com'
export type Who = { sub: string; email: string; name?: string }
export const ADMIN: Who = { sub: 'google-sub-admin', email: 'admin@example.com', name: 'Ada' }

const google = await generateKeyPair('RS256', { extractable: true })
const attacker = await generateKeyPair('RS256', { extractable: true })
const jwk = { ...(await exportJWK(google.publicKey)), kid: 'google-1', alg: 'RS256', use: 'sig' }
export const app = createApp({ googleKeys: createLocalJWKSet({ keys: [jwk] }) })

/** The static files: a fake that says what it would have served. */
const assets = {
  fetch: async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname
    if (path === '/data/index.json') return Response.json({ offers: 'nightly offers' })
    if (path.startsWith('/data/')) return new Response('<html>app</html>', { headers: { 'Content-Type': 'text/html' } })
    return new Response('<html>app</html>', { headers: { 'Content-Type': 'text/html' } })
  },
} as unknown as Fetcher
export const testEnv: Env = { ...(env as unknown as Env), ASSETS: assets }

let ip = 0
export function call(path: string, init: RequestInit & { cookie?: string; ip?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.cookie) headers.set('Cookie', init.cookie)
  headers.set('CF-Connecting-IP', init.ip ?? `10.0.${Math.floor(++ip / 250)}.${ip % 250}`)
  return app.fetch(new Request(ORIGIN + path, { ...init, headers }), testEnv)
}

/** POST with JSON from this site, as the pages do. */
export function post(path: string, body: unknown, opts: { cookie?: string; ip?: string; headers?: Record<string, string> } = {}) {
  return call(path, {
    method: 'POST',
    body: JSON.stringify(body),
    cookie: opts.cookie,
    ip: opts.ip,
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...opts.headers },
  })
}

export function cookieFrom(res: Response, name: string): { value: string; raw: string } | null {
  for (const raw of res.headers.getSetCookie()) {
    const [pair] = raw.split(';')
    const eq = pair.indexOf('=')
    if (pair.slice(0, eq).trim() === name) return { value: pair.slice(eq + 1), raw }
  }
  return null
}

type TokenOpts = { claims?: JWTPayload; key?: CryptoKey; kid?: string; expiresIn?: number }

export function googleToken(nonce: string, who: Who = ADMIN, opts: TokenOpts = {}) {
  const now = Math.floor(Date.now() / 1000)
  const exp = typeof opts.expiresIn === 'number' ? opts.expiresIn : now + 3600
  // every claim in one object, so a test can replace any of them (aud, iss, email_verified...)
  return new SignJWT({
    iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: who.sub, iat: now, exp,
    email: who.email, email_verified: true, name: who.name ?? 'Test', nonce, ...opts.claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: opts.kid ?? 'google-1' })
    .sign(opts.key ?? google.privateKey)
}
export const attackerKey = attacker.privateKey

/** Opens the login page as a browser would: returns the nonce it put in the cookie. */
export async function openLoginPage(): Promise<string> {
  const res = await call('/auth/login', { headers: { Accept: 'text/html' } })
  const nonce = cookieFrom(res, '__Host-nonce')
  if (!nonce) throw new Error('no nonce cookie')
  return nonce.value
}

/** Full login: page, Google token, POST. Returns the response and the session cookie header. */
export async function login(who: Who = ADMIN, opts: TokenOpts & { sessionCookie?: string } = {}) {
  const nonce = await openLoginPage()
  const credential = await googleToken(nonce, who, opts)
  const cookie = [`__Host-nonce=${nonce}`, opts.sessionCookie].filter(Boolean).join('; ')
  const res = await post('/auth/google', { credential }, { cookie })
  const session = cookieFrom(res, '__Host-session')
  return { res, session, cookie: session ? `__Host-session=${session.value}` : '' }
}

export async function resetDb() {
  await testEnv.DB.batch([
    testEnv.DB.prepare('DELETE FROM sessions'),
    testEnv.DB.prepare('DELETE FROM users'),
    testEnv.DB.prepare('DELETE FROM security_log'),
  ])
}

export async function addUser(sub: string, email: string, role: 'admin' | 'user' = 'user', active = 1) {
  const row = await testEnv.DB
    .prepare("INSERT INTO users (google_sub, email, role, active, created_at) VALUES (?, ?, ?, ?, unixepoch()) RETURNING id")
    .bind(sub, email, role, active)
    .first<{ id: number }>()
  return row!.id
}

export async function lastRefusal() {
  return testEnv.DB
    .prepare("SELECT detail FROM security_log WHERE event = 'login_refused' ORDER BY id DESC LIMIT 1")
    .first<string>('detail')
}
