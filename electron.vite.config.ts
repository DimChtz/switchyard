import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        // The plugin host runs in its own process (services/plugins.ts starts it).
        // (And pluginPack, the packager on the command line - plain Node, no Electron.)
        input: { index: resolve('src/main/index.ts'), pluginHost: resolve('src/main/pluginHost.ts'), pluginPack: resolve('src/main/pluginPack.ts') }
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()],
    // (Voice input's engine runs in a module worker.)
    worker: { format: 'es' },
    // Minified (a third of the size, so it loads faster), keeping functions' and classes' names - error
    // reports and the logs still say which component it was.
    build: { minify: 'esbuild' },
    esbuild: { keepNames: true }
  }
})
