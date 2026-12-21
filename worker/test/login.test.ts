// The security tests of docs/jobhunt-web.md ("Sicurezza del login"): every attack must be refused.
import { SignJWT, UnsecuredJWT } from 'jose'
import { beforeEach, describe, expect, it } from 'vitest'
import { sha256 } from '../src/crypto'
import {
  ADMIN, addUser, attackerKey, call, CLIENT_ID, cookieFrom, googleToken, lastRefusal, login, openLoginPage, ORIGIN, post,
  resetDb, testEnv,
} from './helpers'

beforeEach(resetDb)

async function refusedWith(credential: string, nonce: string, status: number) {
  const res = await post('/auth/google', { credential }, { cookie: `__Host-nonce=${nonce}` })
  expect(res.status).toBe(status)
  expect(cookieFrom(res, '__Host-session')).toBeNull()
  return res
}

describe('Google login', () => {
  it('lets the admin in at the first login, recognised from then on by the Google id', async () => {
    const { res, session } = await login()
    expect(res.status).toBe(200)
    expect(session!.raw).toMatch(/HttpOnly/i)
    expect(session!.raw).toMatch(/Secure/i)
    expect(session!.raw).toMatch(/SameSite=Lax/i)
    expect(session!.raw).toMatch(/Path=\//)
    expect(session!.raw).toMatch(/Max-Age=2592000/)
    const user = await testEnv.DB.prepare('SELECT google_sub, email, role FROM users').all()
    expect(user.results).toEqual([{ google_sub: ADMIN.sub, email: ADMIN.email, role: 'admin' }])
    // the nonce is single use
    expect(cookieFrom(res, '__Host-nonce')!.raw).toMatch(/Max-Age=0/)
  })

  it('refuses a token signed by someone else than Google', async () => {
    const nonce = await openLoginPage()
    await refusedWith(await googleToken(nonce, ADMIN, { key: attackerKey }), nonce, 401)
    expect(await lastRefusal()).toBe('signature')
  })

  it('refuses a token made for another site (audience)', async () => {
    const nonce = await openLoginPage()
    await refusedWith(await googleToken(nonce, ADMIN, { claims: { aud: 'other-app.apps.googleusercontent.com' } }), nonce, 401)
    expect(await lastRefusal()).toBe('audience')
  })

  it('refuses a token not issued by Google', async () => {
    const nonce = await openLoginPage()
    await refusedWith(await googleToken(nonce, ADMIN, { claims: { iss: 'https://evil.example' } }), nonce, 401)
    expect(await lastRefusal()).toBe('issuer')
  })

  it('refuses an expired token', async () => {
    const nonce = await openLoginPage()
    await refusedWith(await googleToken(nonce, ADMIN, { expiresIn: Math.floor(Date.now() / 1000) - 60 }), nonce, 401)
    expect(await lastRefusal()).toBe('expired')
  })

  it('refuses an email Google has not verified', async () => {
    const nonce = await openLoginPage()
    await refusedWith(await googleToken(nonce, ADMIN, { claims: { email_verified: false } }), nonce, 401)
    expect(await lastRefusal()).toBe('email_not_verified')
    expect((await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM users').first<number>('n'))).toBe(0)
  })

  it('refuses a token asked by another browser (nonce), or without the login page cookie', async () => {
    const nonce = await openLoginPage()
    const other = await openLoginPage()
    await refusedWith(await googleToken(other, ADMIN), nonce, 401)
    expect(await lastRefusal()).toBe('nonce')
    const res = await post('/auth/google', { credential: await googleToken(nonce, ADMIN) })
    expect(res.status).toBe(400)
  })

  it('refuses unsigned tokens and tokens signed with a shared secret', async () => {
    const nonce = await openLoginPage()
    const unsigned = new UnsecuredJWT({ email: ADMIN.email, email_verified: true, nonce })
      .setIssuer('https://accounts.google.com').setAudience(CLIENT_ID).setSubject(ADMIN.sub).setIssuedAt()
      .setExpirationTime('1h').encode()
    await refusedWith(unsigned, nonce, 401)
    const hmac = await new SignJWT({ email: ADMIN.email, email_verified: true, nonce })
      .setProtectedHeader({ alg: 'HS256', kid: 'google-1' }).setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID).setSubject(ADMIN.sub).setIssuedAt().setExpirationTime('1h')
      .sign(new TextEncoder().encode('a-secret-the-attacker-chose-32-bytes!'))
    await refusedWith(hmac, nonce, 401)
    await refusedWith('not-a-token', nonce, 401)
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM users').first<number>('n')).toBe(0)
  })

  it('refuses a valid Google account that is not on the list', async () => {
    const { res } = await login({ sub: 'google-sub-stranger', email: 'stranger@example.com' })
    expect(res.status).toBe(403)
    expect(await lastRefusal()).toBe('not_listed')
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM users').first<number>('n')).toBe(0)
  })

  it('makes only one admin from the email: a second account with that email stays out', async () => {
    expect((await login()).res.status).toBe(200)
    const { res } = await login({ sub: 'google-sub-other', email: ADMIN.email })
    expect(res.status).toBe(403)
    expect(await testEnv.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first<number>('n')).toBe(1)
  })

  it('refuses a blocked person', async () => {
    await addUser('google-sub-friend', 'friend@example.com', 'user', 0)
    const { res } = await login({ sub: 'google-sub-friend', email: 'friend@example.com' })
    expect(res.status).toBe(403)
    expect(await lastRefusal()).toBe('blocked')
  })

  it('does not read an oversized body', async () => {
    const nonce = await openLoginPage()
    const res = await post('/auth/google', { credential: 'x'.repeat(10_000) }, { cookie: `__Host-nonce=${nonce}` })
    expect(res.status).toBe(400)
  })

  it('stops after 10 attempts a minute from the same address', async () => {
    const statuses = []
    for (let i = 0; i < 12; i++) {
      statuses.push((await post('/auth/google', { credential: 'x' }, { ip: '203.0.113.9' })).status)
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
  })
})

describe('sessions', () => {
  it('keeps only the hash of the session id in the database', async () => {
    const { session } = await login()
    const row = await testEnv.DB.prepare('SELECT id_hash FROM sessions').first<string>('id_hash')
    expect(row).not.toBe(session!.value)
    expect(row).toBe(await sha256(session!.value))
  })

  it('opens the offers with a valid session', async () => {
    const { cookie } = await login()
    const res = await call('/data/index.json', { cookie })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ offers: 'nightly offers' })
  })

  it('refuses a missing, invented or malformed session', async () => {
    expect((await call('/data/index.json')).status).toBe(401)
    expect((await call('/data/index.json', { cookie: '__Host-session=' + 'A'.repeat(43) })).status).toBe(401)
    expect((await call('/data/index.json', { cookie: '__Host-session=../../etc' })).status).toBe(401)
    // without the __Host- prefix the cookie is not ours
    const { session } = await login()
    expect((await call('/data/index.json', { cookie: `session=${session!.value}` })).status).toBe(401)
  })

  it('refuses an expired session', async () => {
    const { cookie } = await login()
    await testEnv.DB.prepare('UPDATE sessions SET expires_at = unixepoch() - 1').run()
    expect((await call('/data/index.json', { cookie })).status).toBe(401)
  })

  it('closes the session on the server at logout', async () => {
    const { cookie } = await login()
    const res = await post('/auth/logout', {}, { cookie })
    expect(res.status).toBe(200)
    expect(cookieFrom(res, '__Host-session')!.raw).toMatch(/Max-Age=0/)
    expect((await call('/data/index.json', { cookie })).status).toBe(401) // the old cookie is dead
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first<number>('n')).toBe(0)
  })

  it('gives a new id at every login and drops the old one', async () => {
    const first = await login()
    const second = await login(ADMIN, { sessionCookie: first.cookie })
    expect(second.session!.value).not.toBe(first.session!.value)
    expect((await call('/data/index.json', { cookie: first.cookie })).status).toBe(401)
    expect((await call('/data/index.json', { cookie: second.cookie })).status).toBe(200)
  })

  it('blocking a person closes all their sessions at once', async () => {
    const admin = await login()
    const friendId = await addUser('google-sub-friend', 'friend@example.com')
    const phone = await login({ sub: 'google-sub-friend', email: 'friend@example.com' })
    const laptop = await login({ sub: 'google-sub-friend', email: 'friend@example.com' })
    expect((await call('/data/index.json', { cookie: phone.cookie })).status).toBe(200)

    expect((await post(`/api/admin/users/${friendId}/block`, {}, { cookie: admin.cookie })).status).toBe(200)
    expect((await call('/data/index.json', { cookie: phone.cookie })).status).toBe(401)
    expect((await call('/data/index.json', { cookie: laptop.cookie })).status).toBe(401)
    expect((await login({ sub: 'google-sub-friend', email: 'friend@example.com' })).res.status).toBe(403)
  })

  it('a session whose person was blocked directly in the database stops working', async () => {
    const friendId = await addUser('google-sub-friend', 'friend@example.com')
    const { cookie } = await login({ sub: 'google-sub-friend', email: 'friend@example.com' })
    await testEnv.DB.prepare('UPDATE users SET active = 0 WHERE id = ?').bind(friendId).run()
    expect((await call('/data/index.json', { cookie })).status).toBe(401)
  })
})

describe('requests', () => {
  it('without login: pages go to the login, files and offers get 401', async () => {
    const page = await call('/offerte', { headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate' } })
    expect(page.status).toBe(302)
    expect(page.headers.get('Location')).toBe('/auth/login?next=%2Fofferte')
    for (const path of ['/', '/data/index.json', '/data/jobs/abc.json', '/assets/index.js', '/index.html', '/auth/me', '/api/admin/users']) {
      expect((await call(path)).status, path).toBe(401)
    }
  })

  it('refuses changes from another site, without Origin, or not in JSON', async () => {
    const { cookie } = await login()
    const evil = await post('/auth/logout', {}, { cookie, headers: { Origin: 'https://evil.example' } })
    expect(evil.status).toBe(403)
    const noOrigin = await call('/auth/logout', { method: 'POST', cookie, headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(noOrigin.status).toBe(403)
    const form = await call('/auth/logout', {
      method: 'POST', cookie, body: 'a=1', headers: { Origin: ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded' },
    })
    expect(form.status).toBe(403)
    // still logged in: none of them did anything
    expect((await call('/data/index.json', { cookie })).status).toBe(200)
  })

  it('a normal user cannot use the admin addresses', async () => {
    await login()
    await addUser('google-sub-friend', 'friend@example.com')
    const friend = await login({ sub: 'google-sub-friend', email: 'friend@example.com' })
    expect((await call('/api/admin/users', { cookie: friend.cookie })).status).toBe(403)
    expect((await post('/api/admin/users/1/block', {}, { cookie: friend.cookie })).status).toBe(403)
    const logged = await testEnv.DB.prepare("SELECT COUNT(*) AS n FROM security_log WHERE event = 'admin_refused'").first<number>('n')
    expect(logged).toBe(2)
  })

  it('the admin sees the people and cannot lock themselves out', async () => {
    const admin = await login()
    const list = await call('/api/admin/users', { cookie: admin.cookie })
    expect(list.status).toBe(200)
    const { users } = await list.json<{ users: { id: number; role: string }[] }>()
    expect(users.map((u) => u.role)).toEqual(['admin'])
    expect((await post(`/api/admin/users/${users[0].id}/block`, {}, { cookie: admin.cookie })).status).toBe(400)
    expect((await post('/api/admin/users/abc/block', {}, { cookie: admin.cookie })).status).toBe(400)
    expect((await post('/api/admin/users/999/block', {}, { cookie: admin.cookie })).status).toBe(404)
  })

  it('a missing offer file is a 404, not the app page', async () => {
    const { cookie } = await login()
    expect((await call('/data/jobs/missing.json', { cookie })).status).toBe(404)
  })

  it('never writes tokens or cookies to the security log', async () => {
    const nonce = await openLoginPage()
    const credential = await googleToken(nonce, ADMIN)
    const res = await post('/auth/google', { credential }, { cookie: `__Host-nonce=${nonce}` })
    const session = cookieFrom(res, '__Host-session')!.value
    await post('/auth/google', { credential: await googleToken(nonce, ADMIN, { key: attackerKey }) }, { cookie: `__Host-nonce=${nonce}` })
    const rows = JSON.stringify((await testEnv.DB.prepare('SELECT * FROM security_log').all()).results)
    for (const secret of [credential, session, nonce, ADMIN.email]) expect(rows).not.toContain(secret)
  })
})

describe('login page and headers', () => {
  it('serves the login page with a strict policy that only adds Google', async () => {
    const res = await call('/auth/login', { headers: { Accept: 'text/html' } })
    expect(res.status).toBe(200)
    const csp = res.headers.get('Content-Security-Policy')!
    expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client")
    expect(csp).toContain("frame-ancestors 'none'")
    const scripts = csp.split('; ').find((d) => d.startsWith('script-src'))!
    expect(scripts).not.toContain('unsafe')
    expect(res.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const html = await res.text()
    expect(html).toContain(`data-client-id="${CLIENT_ID}"`)
    expect(html).not.toMatch(/<script>|<style>| on\w+=/) // no inline code
  })

  it('only sends back to a page of this site after the login', async () => {
    for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example', '/a"><script>']) {
      const html = await (await call(`/auth/login?next=${encodeURIComponent(next)}`)).text()
      expect(html, next).toContain('data-next="/"')
    }
    const html = await (await call('/auth/login?next=%2Fcandidature')).text()
    expect(html).toContain('data-next="/candidature"')
  })

  it('a logged-in person on the login page goes straight in', async () => {
    const { cookie } = await login()
    const res = await call('/auth/login?next=%2Fofferte', { cookie })
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toBe('/offerte')
  })

  it('puts the security headers on every answer, refusals included', async () => {
    const { cookie } = await login()
    for (const res of [await call('/', { cookie }), await call('/data/index.json'), await call('/auth/login.js')]) {
      expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
      expect(res.headers.get('X-Frame-Options')).toBe('DENY')
      expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=')
    }
    const app = await call('/', { cookie })
    expect(app.headers.get('Content-Security-Policy')).toContain("script-src 'self';")
    expect(app.headers.get('Cache-Control')).toMatch(/^private/)
  })
})
