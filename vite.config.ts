import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

// VERSION-1: which build a device is running — commit and build time, shown in the menu footer.
// Cloudflare Pages sets CF_PAGES_COMMIT_SHA / CF_PAGES_BRANCH while it builds; on a laptop we ask git.
const git = (cmd: string) => { try { return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' } }
const APP_VERSION = {
  sha: (process.env.CF_PAGES_COMMIT_SHA || git('git rev-parse HEAD') || 'dev').slice(0, 7),
  branch: process.env.CF_PAGES_BRANCH || git('git rev-parse --abbrev-ref HEAD') || 'local',
  built: new Date().toISOString(),
}

export default defineConfig(() => {
  return {
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Golden Korean BBQ', short_name: 'Golden', description: 'Inventory, POS and reservations',
        theme_color: '#0e0e10', background_color: '#0e0e10', display: 'standalone', start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2,ttf}'],
        navigateFallbackDenylist: [/^\/functions/],
        importScripts: ['push-sw.js'],   // PUSH-1: phone alerts
      },
    }),
  ],
  }
})
