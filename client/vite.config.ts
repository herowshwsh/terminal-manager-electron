import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const appConfig = JSON.parse(
  readFileSync(resolve(__dirname, '../config/app-config.json'), 'utf-8')
)

const serverPort = Number(
  process.env.VITE_SERVER_PORT || process.env.SERVER_PORT || appConfig.serverPort || 9006
)
const clientPort = Number(
  process.env.VITE_CLIENT_PORT || process.env.CLIENT_PORT || appConfig.clientPort || 3007
)

export default defineConfig({
  plugins: [react()],
  server: {
    port: clientPort,
    proxy: {
      '/api': `http://localhost:${serverPort}`,
      '/ws': {
        target: `ws://localhost:${serverPort}`,
        ws: true
      },
      '/ssh': {
        target: `ws://localhost:${serverPort}`,
        ws: true
      },
      '/local': {
        target: `ws://localhost:${serverPort}`,
        ws: true
      },
      '/agent': {
        target: `ws://localhost:${serverPort}`,
        ws: true
      }
    }
  },
  define: {
    'import.meta.env.VITE_SERVER_PORT': JSON.stringify(String(serverPort)),
    'import.meta.env.VITE_CLIENT_PORT': JSON.stringify(String(clientPort))
  }
})
