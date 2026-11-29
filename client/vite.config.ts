import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5174,
    strictPort: true,
    proxy: { '/api': 'http://localhost:5173' },
  },
  build: { outDir: '../server/wwwroot', emptyOutDir: true },
})
