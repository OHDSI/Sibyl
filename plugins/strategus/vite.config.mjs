import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import vuetify from 'vite-plugin-vuetify';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
const __dirname = dirname(fileURLToPath(import.meta.url));
// Default target is the sibyl shell's plugin dir (dev/CI `npm run build`,
// matching how the plugin is actually consumed at runtime). Standalone
// package builds (npm publish) set STRATEGUS_OUT_DIR=dist via `build:pkg`.
const OUT_DIR = process.env.STRATEGUS_OUT_DIR
  ? join(__dirname, process.env.STRATEGUS_OUT_DIR)
  : join(__dirname, '../sibyl/public/plugins/strategus-plugin');

// The embedded build inherits host styles. Standalone Vite pages need their own.
export default defineConfig(({ command }) => ({
  plugins: [
    vue(),
    vuetify({ autoImport: true, styles: command === 'build' ? 'none' : true }),
  ],
  build: {
    cssCodeSplit: false,
    lib: {
      entry: './src/main.ts',
      formats: ['system'],
      fileName: 'index',
    },
    rollupOptions: {
      external: ['vue'],
      output: {
        format: 'system',
        globals: { vue: 'vue' },
      },
    },
    outDir: OUT_DIR,
    emptyOutDir: true,
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production'),
  },
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['tests/**/*.spec.ts'],
  },
}));
