/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />
interface ImportMetaEnv { readonly VITE_SUPABASE_URL?: string; readonly VITE_SUPABASE_ANON_KEY?: string; readonly VITE_TURNSTILE_SITE_KEY?: string }

/** VERSION-1: set at build time in vite.config.ts */
declare const __APP_VERSION__: { sha: string; branch: string; built: string }
