import { gzipSync } from 'node:zlib'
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

export default defineConfig({
  plugins: [react(), compressCppGrammar()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.COCKPIT_BACKEND_URL || `http://127.0.0.1:${process.env.PORT || '4000'}`,
        changeOrigin: true
      }
    }
  }
})
