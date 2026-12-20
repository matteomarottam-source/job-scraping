// Every query of the Worker, in one place. Always prepared statements with bound values.
import { nowSeconds, randomToken, sha256 } from './crypto'
import type { GoogleIdentity } from './google'

export const SESSION_DAYS = 30
const LOG_DAYS = 180

export type User = { id: number; email: string; name: string | null; role: 'admin' | 'user'; active: number }
export type SessionUser = User & { sessionHash: string }

const USER_COLS = 'id, email, name, role, active'

export function findUserBySub(db: D1Database, sub: string): Promise<User | null> {
  return db.prepare(`SELECT ${USER_COLS} FROM users WHERE google_sub = ?`).bind(sub).first<User>()
}

/** The first admin: only while no admin exists yet, in one statement (no two can slip in). */
export function createFirstAdmin(db: D1Database, who: GoogleIdentity): Promise<User | null> {
  const now = nowSeconds()
  return db
    .prepare(
      `INSERT INTO users (google_sub, email, name, role, active, created_at)
       SELECT ?1, ?2, ?3, 'admin', 1, ?4
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
       RETURNING ${USER_COLS}`,
    )
    .bind(who.sub, who.email, who.name, now)
    .first<User>()
}

/** A new session: the random id goes to the cookie, only its hash to the database. */
export async function createSession(db: D1Database, user: User, who: GoogleIdentity): Promise<string> {
  const token = randomToken()
  const now = nowSeconds()
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM security_log WHERE at < ?').bind(now - LOG_DAYS * 86400),
    db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), user.id, now, now + SESSION_DAYS * 86400),
    db.prepare('UPDATE users SET last_login_at = ?, email = ?, name = ? WHERE id = ?')
      .bind(now, who.email, who.name, user.id),
  ])
  return token
}

/** Who this session id belongs to: only if it exists, has not expired and the person is not blocked. */
export async function sessionUser(db: D1Database, token: string): Promise<SessionUser | null> {
  const hash = await sha256(token)
  const user = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.active FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id_hash = ? AND s.expires_at > ? AND u.active = 1`,
    )
    .bind(hash, nowSeconds())
    .first<User>()
  return user ? { ...user, sessionHash: hash } : null
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256(token)).run()
}

export async function log(db: D1Database, event: string, userId: number | null = null, detail: string | null = null) {
  await db
    .prepare('INSERT INTO security_log (at, event, user_id, detail) VALUES (?, ?, ?, ?)')
    .bind(nowSeconds(), event, userId, detail)
    .run()
}

export function listUsers(db: D1Database) {
  return db
    .prepare('SELECT id, email, name, role, active, created_at, last_login_at FROM users ORDER BY id')
    .all()
    .then((r) => r.results)
}

/** Blocks a person and closes all their sessions at once. Admins cannot be blocked (no lock-out). */
export async function setActive(db: D1Database, id: number, active: boolean): Promise<'ok' | 'missing' | 'admin'> {
  const target = await db.prepare('SELECT role FROM users WHERE id = ?').bind(id).first<{ role: string }>()
  if (!target) return 'missing'
  if (target.role === 'admin') return 'admin'
  await db.batch([
    db.prepare("UPDATE users SET active = ? WHERE id = ? AND role <> 'admin'").bind(active ? 1 : 0, id),
    ...(active ? [] : [db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)]),
  ])
  return 'ok'
}
