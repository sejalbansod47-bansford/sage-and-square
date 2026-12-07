import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const base = process.env.VITE_BASE_PATH || '/'
const manifest = {
  name: 'Sage & Square',
  short_name: 'Sage & Square',
  description: 'A pixel art studio for iPad',
  theme_color: '#24372d',
  background_color: '#f4f5ee',
  display: 'standalone' as const,
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
}

function manifestOnly(): Plugin {
  const filename = 'manifest.webmanifest'
  return {
    name: 'sage-square-manifest',
    apply: 'build',
    transformIndexHtml: () => [{
      tag: 'link',
      attrs: { rel: 'manifest', href: base + filename, crossorigin: 'use-credentials' },
      injectTo: 'head',
    }],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: filename, source: JSON.stringify({ ...manifest, start_url: base, scope: base }) })
    },
  }
}

export default defineConfig({
  base,
  plugins: [
    react(),
    process.env.VITE_DISABLE_PWA === '1' ? manifestOnly() : VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'],
      manifest: { ...manifest, description: 'An offline pixel art studio for iPad' },
    }),
  ],
})
