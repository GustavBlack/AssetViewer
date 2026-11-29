import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'
import { resolve } from 'path'

const root = __dirname

export default defineConfig({
  plugins: [
    electron([
      {
        entry: resolve(root, 'src/main/index.ts'),
        vite: {
          root,
          build: {
            outDir: 'dist-electron/main',
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(root, 'src/preload/index.ts'),
        onstart(args) {
          args.reload()
        },
        vite: {
          root,
          build: {
            outDir: 'dist-electron/preload',
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
    ]),
    renderer(),
  ],
  root: 'src/renderer',
  // The shared static assets (HDR environments, Draco decoder, icons) live in
  // the project-root /public, not under the renderer root.
  publicDir: resolve(root, 'public'),
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@renderer': resolve(root, 'src/renderer'),
      '@main': resolve(root, 'src/main'),
    },
  },
})
