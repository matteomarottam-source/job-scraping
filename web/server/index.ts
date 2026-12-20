// Starts the local app:  npm start  ->  http://jobhunt.localhost:8765 (listens on 127.0.0.1 only)
// Serves the built React app (dist/) and the API. Use `npm run dev` while changing the UI.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.ts'
import { resolveHome } from './home.ts'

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

const HOME = resolveHome(ROOT)
const { app } = createApp({ root: ROOT, home: HOME, dbPath: values.db })

if (fs.existsSync(DIST)) {
  const rel = path.relative(process.cwd(), DIST)
  app.use('/*', serveStatic({ root: rel }))
  app.get('*', serveStatic({ path: path.join(rel, 'index.html') })) // client-side routes
}

const port = Number(values.port)
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () => {
  // browsers (and macOS) send every *.localhost name to this machine: the address bar reads "jobhunt"
  const url = `http://jobhunt.localhost:${port}`
  console.log(`\n  jobhunt è aperto su ${url}  (Ctrl+C per chiudere)`)
  if (HOME !== ROOT) console.log(`  I tuoi dati sono in ${HOME}`)
  console.log('')
  if (!values['no-browser'] && fs.existsSync(DIST)) {
    const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]
    spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore' }).unref()
  }
})

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EADDRINUSE') throw err
  console.error(
    `\n  La porta ${port} è già occupata: probabilmente jobhunt (o la vecchia dashboard) è già aperto.\n` +
      `  Chiudi l'altro terminale con Ctrl+C, oppure usa un'altra porta: npm start -- --port ${port + 1}\n`,
  )
  process.exit(1)
})
