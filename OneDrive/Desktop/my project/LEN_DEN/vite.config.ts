import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

const projectRoot = dirname(fileURLToPath(import.meta.url))
const publicShellAssets = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/lenden-logo.png',
  '/lenden-mark.png',
  '/pwa-icon.svg',
  '/pwa-192.png',
  '/pwa-512.png',
  '/apple-touch-icon.png',
]

function appShellServiceWorker(): Plugin {
  return {
    name: 'len-den-app-shell-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assetNames = Object.keys(bundle).filter((name) => !name.endsWith('.map')).sort()
      const precacheUrls = [...new Set([...publicShellAssets, ...assetNames.map((name) => `/${name}`)])].sort()
      const template = readFileSync(resolve(projectRoot, 'src/pwa/service-worker.js'), 'utf8')
      const hash = createHash('sha256')

      for (const name of assetNames) {
        const output = bundle[name]
        hash.update(name)
        hash.update(output.type === 'asset' ? output.source : output.code)
      }
      for (const asset of publicShellAssets.filter((name) => name !== '/' && name !== '/index.html')) {
        hash.update(asset)
        hash.update(readFileSync(resolve(projectRoot, 'public', asset.slice(1))))
      }

      hash.update(template)
      const source = template
        .replace('__BUILD_ID__', JSON.stringify(hash.digest('hex').slice(0, 16)))
        .replace('__PRECACHE_URLS__', JSON.stringify(precacheUrls))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), appShellServiceWorker()],
})
