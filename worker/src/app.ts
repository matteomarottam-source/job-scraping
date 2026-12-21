// The door of the site. Order matters and is the whole design:
//   1. security headers on every answer;  2. cross-site requests refused;  3. who is this (session);
//   4. the few public addresses (login page, its two files, the Google login);
//   5. everything registered after the gate needs a session: account, admin, static files and offers.
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { JWTVerifyGetKey } from 'jose'
import { isToken, randomToken } from './crypto'
import {
  createFirstAdmin, createSession, deleteSession, findUserBySub, listUsers, log, SESSION_DAYS, sessionUser,
  setActive, type SessionUser,
} from './db'
import type { Env } from './env'
import { TokenRefused, verifyGoogleToken } from './google'
import { addSecurityHeaders } from './headers'
import { LOGIN_CSS, LOGIN_JS, loginPage, safeNext } from './login-page'

type AppEnv = { Bindings: Env; Variables: { user: SessionUser | null } }

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const NO_ACCESS = 'Questo account Google non ha accesso a jobhunt.'

export function createApp({ googleKeys }: { googleKeys: JWTVerifyGetKey }) {
  const app = new Hono<AppEnv>()

  // 1. Headers, also on errors and refusals.
  app.use(async (c, next) => {
    await next()
    c.res = addSecurityHeaders(c.res, new URL(c.req.url))
  })

  // 2. Anything that changes something must come from this site and be JSON: a form on another site
  //    can do neither, so it cannot act with the visitor's cookie (CSRF). SameSite is the second wall.
  app.use(async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      const sameOrigin = c.req.header('Origin') === new URL(c.req.url).origin
      const json = (c.req.header('Content-Type') ?? '').toLowerCase().startsWith('application/json')
      if (!sameOrigin || !json) return c.json({ error: 'Richiesta rifiutata.' }, 403)
    }
    await next()
  })

  // 3. Who is this: a session id of the right shape, found (by its hash), not expired, person not blocked.
  app.use(async (c, next) => {
    const token = getCookie(c, 'session', 'host')
    c.set('user', isToken(token) ? await sessionUser(c.env.DB, token) : null)
    await next()
  })

  // 4. Public.
  app.get('/auth/login', (c) => {
    const next = safeNext(c.req.query('next'))
    if (c.var.user) return c.redirect(next, 302)
    // One-time value tied to this browser: Google writes it into the token, /auth/google compares it.
    const nonce = randomToken()
    setCookie(c, 'nonce', nonce, { prefix: 'host', httpOnly: true, sameSite: 'Strict', maxAge: 600 })
    return c.html(loginPage({ clientId: c.env.GOOGLE_CLIENT_ID, nonce, next }))
  })
  app.get('/auth/login.js', (c) => c.body(LOGIN_JS, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }))
  app.get('/auth/login.css', (c) => c.body(LOGIN_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8' }))

  app.post('/auth/google', async (c) => {
    const db = c.env.DB
    const refuse = async (reason: string, status: 400 | 401 | 403 | 429 | 503, userId: number | null = null) => {
      await log(db, 'login_refused', userId, reason)
      const error = status === 403 ? NO_ACCESS : status === 429 ? 'Troppi tentativi: aspetta un minuto.' : 'Accesso non riuscito.'
      return c.json({ error }, status)
    }

    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown'
    if (!(await c.env.LOGIN_LIMIT.limit({ key: ip })).success) return refuse('rate_limited', 429)

    // A Google token is about 1 KB: a body announced as bigger is not read at all.
    if (Number(c.req.header('Content-Length') ?? 0) > 8192) return refuse('bad_request', 400)

    const nonce = getCookie(c, 'nonce', 'host')
    deleteCookie(c, 'nonce', { prefix: 'host', path: '/', secure: true }) // single use, whatever happens next
    const text = await c.req.text()
    const body: unknown = text.length > 8192 ? null : (() => { try { return JSON.parse(text) } catch { return null } })()
    const credential = (body as { credential?: unknown } | null)?.credential
    if (typeof credential !== 'string' || credential.length > 4096 || !isToken(nonce) || !c.env.GOOGLE_CLIENT_ID) {
      return refuse('bad_request', 400)
    }

    let who
    try {
      who = await verifyGoogleToken(credential, { keys: googleKeys, clientId: c.env.GOOGLE_CLIENT_ID, nonce })
    } catch (e) {
      if (e instanceof TokenRefused) return refuse(e.reason, e.reason === 'google_keys_unavailable' ? 503 : 401)
      throw e
    }

    // Known by Google's fixed id. The only way in without being on the list: the first admin.
    let user = await findUserBySub(db, who.sub)
    const adminEmail = c.env.ADMIN_EMAIL?.trim().toLowerCase()
    if (!user && adminEmail && who.email === adminEmail) {
      user = await createFirstAdmin(db, who)
      if (user) await log(db, 'admin_created', user.id)
    }
    if (!user) return refuse('not_listed', 403)
    if (!user.active) return refuse('blocked', 403, user.id)

    const old = getCookie(c, 'session', 'host')
    if (isToken(old)) await deleteSession(db, old) // a new id at every login
    const token = await createSession(db, user, who)
    setCookie(c, 'session', token, { prefix: 'host', httpOnly: true, sameSite: 'Lax', maxAge: SESSION_DAYS * 86400 })
    await log(db, 'login', user.id)
    return c.json({ ok: true })
  })

  // 5. The gate: from here on, no session no entry. Pages go to the login, everything else gets 401.
  app.use(async (c, next) => {
    if (c.var.user) return next()
    const page = SAFE_METHODS.has(c.req.method) &&
      (c.req.header('Sec-Fetch-Mode') === 'navigate' || (c.req.header('Accept') ?? '').includes('text/html'))
    if (!page) return c.json({ error: 'Serve il login.' }, 401)
    const back = safeNext(new URL(c.req.url).pathname)
    return c.redirect(back === '/' ? '/auth/login' : `/auth/login?next=${encodeURIComponent(back)}`, 302)
  })

  app.get('/auth/me', (c) => {
    const { email, name, role } = c.var.user!
    return c.json({ email, name, role })
  })

  app.post('/auth/logout', async (c) => {
    const token = getCookie(c, 'session', 'host')
    if (isToken(token)) await deleteSession(c.env.DB, token) // closed on the server, not only in the browser
    deleteCookie(c, 'session', { prefix: 'host', path: '/', secure: true })
    await log(c.env.DB, 'logout', c.var.user!.id)
    return c.json({ ok: true })
  })

  // Admin: the role is checked here, on the server, at every request.
  app.use('/api/admin/*', async (c, next) => {
    const user = c.var.user!
    if (user.role !== 'admin') {
      await log(c.env.DB, 'admin_refused', user.id, new URL(c.req.url).pathname.slice(0, 100))
      return c.json({ error: "Solo per l'admin." }, 403)
    }
    await next()
  })
  app.get('/api/admin/users', async (c) => c.json({ users: await listUsers(c.env.DB) }))
  for (const [action, active] of [['block', false], ['unblock', true]] as const) {
    app.post(`/api/admin/users/:id/${action}`, async (c) => {
      const id = Number(c.req.param('id'))
      if (!Number.isSafeInteger(id) || id <= 0) return c.json({ error: 'Utente non valido.' }, 400)
      const result = await setActive(c.env.DB, id, active)
      if (result === 'missing') return c.json({ error: 'Utente non trovato.' }, 404)
      if (result === 'admin') return c.json({ error: "L'admin non si può bloccare." }, 400)
      await log(c.env.DB, active ? 'user_unblocked' : 'user_blocked', c.var.user!.id, String(id))
      return c.json({ ok: true })
    })
  }
  app.all('/api/*', (c) => c.json({ error: 'Non trovato.' }, 404))

  // The web app and the nightly offers, from the static files.
  app.on(['GET', 'HEAD'], '*', async (c) => {
    const res = await c.env.ASSETS.fetch(c.req.raw)
    // A missing offer file is a 404, not the app's page (the single-page fallback).
    if (new URL(c.req.url).pathname.startsWith('/data/') && !(res.headers.get('Content-Type') ?? '').includes('json')) {
      return c.json({ error: 'Non trovato.' }, 404)
    }
    return res
  })
  app.all('*', (c) => c.json({ error: 'Metodo non consentito.' }, 405))

  app.onError(async (err, c) => {
    console.error('worker error', err instanceof Error ? err.name : 'unknown') // never the request or its cookies
    return c.json({ error: 'Errore del server.' }, 500)
  })

  return app
}
