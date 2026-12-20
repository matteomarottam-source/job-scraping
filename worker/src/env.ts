/** What the Worker receives from Cloudflare (wrangler.jsonc, secrets). */
export type Env = {
  DB: D1Database
  ASSETS: Fetcher
  LOGIN_LIMIT: RateLimit
  /** Public OAuth client id; empty until it is created on Google Cloud. */
  GOOGLE_CLIENT_ID: string
  /** Secret: the Google account with this verified email becomes the admin at its first login. */
  ADMIN_EMAIL?: string
}
