import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative asset paths so the built app loads from Electron's app:// protocol.
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  // Loaded from disk by the desktop app, so bundle size matters little.
  build: { chunkSizeWarningLimit: 2000 },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
