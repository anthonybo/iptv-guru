import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react({
      include: '**/*.{jsx,js}'
    }),
    tailwindcss()
  ],
  esbuild: {
    loader: 'jsx',
    include: /src\/.*\.[jt]sx?$/,
    exclude: []
  },
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.js': 'jsx',
        '.jsx': 'jsx'
      }
    }
  },
  server: {
    host: true,
    // Vite blocks requests whose Host header it doesn't recognise, and raw IPv4 is
    // the only form it allows outright. A leading dot matches any name with that
    // suffix, so this covers every Bonjour name — this Mac's own and any alias —
    // without letting an arbitrary hostname through.
    allowedHosts: ['.local'],
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        ws: true,
        timeout: 0,
        proxyTimeout: 0,
        // When the backend cuts a response short, cut the browser's too. The proxy otherwise
        // leaves it open forever, so a movie whose provider went silent just froze: the
        // player never got the error that makes it reconnect (2026-12-23).
        configure: (proxy) => {
          // And the other way: when the browser drops a request before the first byte (a seek, a
          // switch of copy), drop the backend's too. The proxy kept it open for good, so each
          // one held a provider connection; accounts allow 1-2, so the next went silent.
          proxy.on('proxyReq', (proxyReq, _req, res) => {
            res.on('close', () => { if (!res.writableFinished) proxyReq.destroy() })
          })
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            proxyRes.on('close', () => { if (!proxyRes.complete && !res.writableEnded) res.destroy() })
          })
        },
      }
    }
  },
  // Vitest config (read by `npm test`). Logic/util tests run in plain Node;
  // a component test can opt into a DOM with `// @vitest-environment jsdom`.
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
    // Each worker loads jsdom once instead of once per file; files still get their own globals and
    // modules. Measured 2026-12-29 with 4 workers: 160 s -> 70 s for the same 672 tests.
    pool: 'vmForks',
    // Half the threads: with all of them busy, tests that wait for the page time out.
    maxWorkers: '50%',
    minWorkers: 1,
  }
})
