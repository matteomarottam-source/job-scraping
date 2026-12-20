// "Who is this?" answered by Google: the ID token is a statement signed by Google. jose checks the
// signature against Google's public keys and the claims below; we only add what jose cannot know.
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose'

export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

/** Google's public keys, downloaded and cached by jose (it refreshes them when Google rotates them). */
export const googleKeys: JWTVerifyGetKey = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

export type GoogleIdentity = { sub: string; email: string; name: string | null }

/** A refused token. `reason` goes to the security log, never to the person. */
export class TokenRefused extends Error {
  constructor(readonly reason: string) {
    super(reason)
  }
}

export async function verifyGoogleToken(
  token: string,
  opts: { keys: JWTVerifyGetKey; clientId: string; nonce: string },
): Promise<GoogleIdentity> {
  let payload
  try {
    ;({ payload } = await jwtVerify(token, opts.keys, {
      issuer: GOOGLE_ISSUERS, // made by Google
      audience: opts.clientId, // made for jobhunt, not for another site
      algorithms: ['RS256'], // the only algorithm Google uses: no "none", no HMAC tricks
      requiredClaims: ['sub', 'email', 'iat', 'exp'],
      clockTolerance: 5, // seconds; expiry is checked by jose
    }))
  } catch (e) {
    throw new TokenRefused(reasonOf(e))
  }
  // Asked for this login page: a token stolen elsewhere does not carry this browser's nonce.
  if (typeof payload.nonce !== 'string' || payload.nonce !== opts.nonce) throw new TokenRefused('nonce')
  if (payload.email_verified !== true) throw new TokenRefused('email_not_verified')
  if (typeof payload.sub !== 'string' || !payload.sub || typeof payload.email !== 'string') {
    throw new TokenRefused('claims')
  }
  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name.slice(0, 100) : null,
  }
}

function reasonOf(e: unknown): string {
  if (e instanceof errors.JWTExpired) return 'expired'
  if (e instanceof errors.JWTClaimValidationFailed) {
    if (e.claim === 'aud') return 'audience'
    if (e.claim === 'iss') return 'issuer'
    return 'claims'
  }
  if (e instanceof errors.JWSSignatureVerificationFailed) return 'signature'
  if (e instanceof errors.JWKSNoMatchingKey) return 'unknown_key'
  if (e instanceof errors.JWKSTimeout || e instanceof errors.JWKSInvalid) return 'google_keys_unavailable'
  if (e instanceof errors.JOSEAlgNotAllowed) return 'algorithm'
  return 'malformed'
}
