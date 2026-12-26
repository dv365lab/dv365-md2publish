/// <reference types="vitest/config" />
import { readFile } from 'node:fs'
import { extname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const imageTypes: Record<string, string> = {
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.gif': 'image/gif', '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp',
}

// Articles written by local tools reference pictures by absolute path, which a
// web page cannot open. Serve those pictures to the md2publish page only.
function localImages(): Plugin {
  const handler: Connect.NextHandleFunction = (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/__md2publish/local-image') return next()
    const end = (status: number) => {
      response.statusCode = status
      response.end()
    }
    // Other websites cannot read or embed files: the request has to come from
    // this page, addressed to this computer.
    const host = (request.headers.host ?? '').replace(/:\d+$/, '')
    if (request.method !== 'GET' || request.headers['sec-fetch-site'] !== 'same-origin' ||
        !['127.0.0.1', 'localhost', '[::1]'].includes(host)) return end(403)
    let file = url.searchParams.get('path') ?? ''
    try {
      if (/^file:/i.test(file)) file = fileURLToPath(file)
    } catch {
      return end(400)
    }
    const type = imageTypes[extname(file).toLowerCase()]
    if (!type || !isAbsolute(file)) return end(400)
    readFile(file, (error, data) => {
      if (error) return end(404)
      response.setHeader('Content-Type', type)
      response.setHeader('Cache-Control', 'no-store')
      response.end(data)
    })
  }
  return {
    name: 'md2publish-local-images',
    configureServer(server) { server.middlewares.use(handler) },
    configurePreviewServer(server) { server.middlewares.use(handler) },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localImages()],
  optimizeDeps: {
    include: ['jszip', 'html2canvas-pro', 'highlight.js/lib/core'],
  },
  server: {
    // Bind to IPv4 loopback: Windows firewall is blocking IPv6 (::1)
    // loopback connections, which broke the dev server (EACCES/ERR_CONNECTION_REFUSED).
    host: '127.0.0.1',
    // Prefer this uncommon port, but automatically try the next available one
    // when another process is already using it.
    port: 43187,
    strictPort: false,
    // Vite opens the actual ready URL, including an automatically selected port.
    open: true,
  },
  test: {
    environment: 'jsdom',
  },
})
