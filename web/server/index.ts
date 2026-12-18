// Starts the local app:  npm start  ->  http://127.0.0.1:8765
// Serves the built React app (dist/) and the API. Use `npm run dev` while changing the UI.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.ts'

const WEB = path.resolve(import.meta.dirname, '..')
const ROOT = path.resolve(WEB, '..')
const DIST = path.join(WEB, 'dist')

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '8765' },
    'no-browser': { type: 'boolean', default: false },
    db: { type: 'string' },
  },
})

const { app } = createApp({ root: ROOT, dbPath: values.db })

if (fs.existsSync(DIST)) {
  const rel = path.relative(process.cwd(), DIST)
  app.use('/*', serveStatic({ root: rel }))
  app.get('*', serveStatic({ path: path.join(rel, 'index.html') })) // client-side routes
}

const port = Number(values.port)
serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () => {
  const url = `http://127.0.0.1:${port}`
  console.log(`\n  jobhunt è aperto su ${url}  (Ctrl+C per chiudere)\n`)
  if (!values['no-browser'] && fs.existsSync(DIST)) {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
})
