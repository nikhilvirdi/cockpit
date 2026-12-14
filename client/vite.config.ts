import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const cppGrammar = 'shiki/langs/cpp.mjs'
const compressedCppGrammar = '\0cockpit-cpp-grammar'

function compressCppGrammar(): Plugin {
  return {
    name: 'cockpit-cpp-grammar',
    apply: 'build',
    enforce: 'pre',
    resolveId(id) {
      if (id === cppGrammar) return compressedCppGrammar
    },
    async load(id) {
      if (id !== compressedCppGrammar) return
      const { default: registrations } = await import('shiki/langs/cpp.mjs')
      // Embedded grammars appear more than once. Restore Shiki's original order and shared entries.
      const unique = [...new Set(registrations)]
      const order = registrations.map(grammar => unique.indexOf(grammar))
      const data = gzipSync(JSON.stringify(unique), { level: 9 }).toString('base64')
      return `
        const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), character => character.charCodeAt(0))
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
        export default new Response(stream).json().then(decoded => {
          const grammars = decoded.map(Object.freeze)
          return ${JSON.stringify(order)}.map(index => grammars[index])
        })
      `
    },
  }
}

function demoPage(): Plugin {
  const policy = [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'", "worker-src 'self' blob:", "img-src 'self' data: blob:", "font-src 'self'",
    "base-uri 'none'", "form-action 'none'",
  ].join('; ')
  return {
    name: 'cockpit-static-demo',
    transformIndexHtml(html) {
      return {
        html: html.replace(/^\s*<link[^>]+https:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>/gm, ''),
        tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
      }
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'README.md', source: readFileSync(new URL('../README.md', import.meta.url)) })
    },
  }
}

export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? './' : '/',
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  plugins: [react(), compressCppGrammar(), ...(mode === 'demo' ? [demoPage()] : [])],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + Number(process.env.PORT || 4000),
        changeOrigin: true
      }
    }
  }
}))
