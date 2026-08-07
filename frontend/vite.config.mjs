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
      }
    }
  },
  // Vitest config (read by `npm test`). Logic/util tests run in plain Node;
  // a component test can opt into a DOM with `// @vitest-environment jsdom`.
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
  }
})
