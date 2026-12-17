<template>
  <a-config-provider
    v-if="appStore.config"
    :locale="zhCN"
    :theme="createThemeConfig(true)"
    component-size="medium"
  >
    <a-app class="ant-app">
      <div class="app-container">
        <router-view />
        <BatchTaskFloat />
      </div>
    </a-app>
  </a-config-provider>
</template>

<script setup>
import { provide } from 'vue'
import { useAppStore } from '@/stores/appStore'
import { useI18n } from '@/utils/i18n'
import { createThemeConfig } from '@/utils/antd-theme'
import BatchTaskFloat from '@/components/BatchTaskFloat/index.vue'
import zhCN from 'ant-design-vue/es/locale/zh_CN'

const appStore = useAppStore()
const i18n = useI18n()
provide('i18n', i18n)
void appStore.initConfig()
</script>
