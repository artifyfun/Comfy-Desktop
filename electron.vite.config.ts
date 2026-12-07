import { createRequire } from 'module'
import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)
const { resolveDatadogReleaseVersion } = require('./scripts/datadog-release-version.cjs') as {
  resolveDatadogReleaseVersion: (env?: NodeJS.ProcessEnv) => string
}

const HOST_CONTRACT = '@comfyorg/desktop-host-contract'

process.env.VITE_DATADOG_RUM_VERSION = resolveDatadogReleaseVersion(process.env)

// Artify 品牌：locale 源文件保持上游原文（"Comfy Desktop"），在 renderer 的
// 构建/开发管线上替换成 Artify。主进程侧由 src/main/lib/i18n.ts 在加载时替换；
// vitest 用独立的 vitest.config.ts，不经过这里，所以上游的文案断言不受影响。
const BRAND_SOURCE = 'Comfy Desktop'
const BRAND_REPLACEMENT = 'Artify'
const LOCALE_FILE = /[\\/]locales[\\/](en|zh)\.json$/

function artifyBrandLocales(): Plugin {
  return {
    name: 'artify-brand-locales',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0] ?? ''
      if (!LOCALE_FILE.test(file)) return null
      if (!code.includes(BRAND_SOURCE)) return null
      return { code: code.split(BRAND_SOURCE).join(BRAND_REPLACEMENT), map: null }
    }
  }
}

export default defineConfig({
  main: {
    plugins: [tailwindcss()],
    build: {
      externalizeDeps: { exclude: [HOST_CONTRACT] },
      sourcemap: 'hidden',
      rollupOptions: {
        external: ['node-pty']
      }
    }
  },
  preload: {
    build: {
      externalizeDeps: { exclude: [HOST_CONTRACT] },
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          comfyPreload: resolve(__dirname, 'src/preload/comfyPreload.ts'),
          appsPreload: resolve(__dirname, 'src/preload/appsPreload.ts'),
          terminalPreload: resolve(__dirname, 'src/preload/terminalPreload.ts'),
          comfyTitleBarPreload: resolve(__dirname, 'src/preload/comfyTitleBarPreload.ts'),
          comfyTitlePopupPreload: resolve(__dirname, 'src/preload/comfyTitlePopupPreload.ts'),
          comfyTitleTooltipPreload: resolve(__dirname, 'src/preload/comfyTitleTooltipPreload.ts'),
          comfySystemModalPreload: resolve(__dirname, 'src/preload/comfySystemModalPreload.ts')
        }
      }
    }
  },
  renderer: {
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          panel: resolve(__dirname, 'src/renderer/panel.html'),
          comfyTitleBar: resolve(__dirname, 'src/renderer/comfyTitleBar.html'),
          comfyTitlePopup: resolve(__dirname, 'src/renderer/comfyTitlePopup.html'),
          comfyTitleTooltip: resolve(__dirname, 'src/renderer/comfyTitleTooltip.html'),
          comfySystemModal: resolve(__dirname, 'src/renderer/comfySystemModal.html')
        }
      }
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@locales': resolve('locales')
      }
    },
    plugins: [artifyBrandLocales(), vue(), tailwindcss()]
  }
})
