import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Live Games is same-origin when the authoritative server serves the built site.
// Vite needs an explicit loopback proxy during local development; never fall
// back to the deployed game server. Set this port when running Node with PORT.
const port = process.env.CHAIN_REVIVAL_DEV_API_PORT ?? '3000'
if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('CHAIN_REVIVAL_DEV_API_PORT must be a valid port number')
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '^/(?:api/browser-game(?:\\?|$)|game/)': {
        target: `http://127.0.0.1:${Number(port)}`,
        ws: true,
      },
      '^/api/(?:live-games|survival-scores)(?:/|\\?|$)': {
        target: `http://127.0.0.1:${Number(port)}`,
        configure(proxy) {
          proxy.on('proxyReq', proxyRequest => {
            // The public games and scores endpoints do not need browser credentials.
            proxyRequest.removeHeader('cookie')
            proxyRequest.removeHeader('authorization')
          })
        },
      },
    },
  },
})
