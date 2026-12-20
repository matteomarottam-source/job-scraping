import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Web version in development (`npm run dev:web`): serves an export folder at /data, as the site will.
// JOBHUNT_WEB_DATA picks the folder (`jobhunt-jobs web-export --out ...`), default output/web.
function webData(dir: string): Plugin {
  const root = path.resolve(dir)
  return {
    name: 'jobhunt-web-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/data', (req, res) => {
        const file = path.resolve(root, `.${decodeURIComponent((req.url ?? '').split('?')[0])}`)
        if (!file.startsWith(root + path.sep) || !file.endsWith('.json') || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
          res.statusCode = 404
          res.end()
          return
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        fs.createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(), tailwindcss(),
    ...(mode === 'web' ? [webData(process.env.JOBHUNT_WEB_DATA ?? path.resolve(import.meta.dirname, '../output/web'))] : []),
  ],
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, './shared'),
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: { chunkSizeWarningLimit: 1000 },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8765' },
  },
}))
