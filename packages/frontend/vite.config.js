import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { AntDesignVueResolver } from 'unplugin-vue-components/resolvers'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  base: '/',
  plugins: [
    vue(),
    Components({
      resolvers: [AntDesignVueResolver({ importStyle: false })],
    }),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist/frontend',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (
            id.includes('node_modules/vue/') ||
            id.includes('node_modules/vue-router/') ||
            id.includes('node_modules/pinia/')
          ) {
            return 'vue-vendor'
          }
          if (
            id.includes('node_modules/ant-design-vue/') ||
            id.includes('node_modules/@ant-design/icons-vue/')
          ) {
            return 'antd-vendor'
          }
          if (id.includes('node_modules/xlsx/')) return 'xlsx-vendor'
          if (id.includes('node_modules/dayjs/') || id.includes('node_modules/localforage/')) {
            return 'utils-vendor'
          }
          return undefined
        },
      },
    },
  },
})
