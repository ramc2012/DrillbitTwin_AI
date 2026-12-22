import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig(({ mode }: { mode: string }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'
  const wsTarget = env.VITE_WS_PROXY_TARGET || apiTarget.replace(/^http/i, 'ws')

  return {
    plugins: [react()],
    test: { environment: 'jsdom', setupFiles: './tests/setup.ts', include: ['tests/**/*.test.{ts,tsx}'], server: { deps: { inline: [/@mui/] } } },
    server: {
      host: '0.0.0.0',
      port: 3001,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          secure: false,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/ws': {
          target: wsTarget,
          ws: true,
          changeOrigin: true,
          secure: false,
        }
      },
      allowedHosts: true,
    },
    build: {
      assetsDir: 'static',
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/react-router-dom/')) {
              return 'react-vendor'
            }
            if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/victory-vendor/')) {
              return 'charts'
            }
            if (id.includes('/uplot/')) {
              return 'time-charts'
            }
            if (id.includes('/lucide-react/')) {
              return 'icons'
            }
            if (id.includes('/react-grid-layout/') || id.includes('/react-resizable/') || id.includes('/resize-observer-polyfill/')) {
              return 'grid-layout'
            }
            if (id.includes('/html-to-image/')) {
              return 'export-tools'
            }
            return undefined
          },
        },
      },
    }
  }
})
