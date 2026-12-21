// Random values and hashes from the runtime's own Web Crypto: nothing hand-made.

const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** 32 random bytes as base64url (43 characters): session ids and login nonces. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** True only for values shaped like randomToken(): anything else is refused before any lookup. */
export const isToken = (value: string | undefined): value is string => !!value && TOKEN.test(value)

/** SHA-256 as hex: what the database keeps instead of the session id itself. */
export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const nowSeconds = () => Math.floor(Date.now() / 1000)
