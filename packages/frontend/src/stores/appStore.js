import { ref } from 'vue'
import { defineStore } from 'pinia'
import { setLanguage } from '@/utils/i18n'

const defaultConfig = () => ({
  comfyHost: null,
  serverHost: '',
  lang: 'zh',
  theme: 'dark',
  activeAppId: '',
})

async function readJson(res) {
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json.success === false) {
    throw new Error(json.message || `HTTP ${res.status}`)
  }
  return json
}

export const useAppStore = defineStore('app', () => {
  const config = ref(defaultConfig())
  const workflows = ref([])
  const isLoading = ref(false)

  async function initConfig() {
    isLoading.value = true
    try {
      const res = await fetch('/api/config', { method: 'POST' })
      const json = await readJson(res)
      const data = json.data || {}
      config.value = {
        ...defaultConfig(),
        ...data,
        serverHost: data.serverHost || window.location.origin,
        lang: data.lang || 'zh',
      }
      workflows.value = Array.isArray(data.workflows) ? data.workflows : []
      setLanguage(config.value.lang)
    } finally {
      isLoading.value = false
    }
  }

  async function refreshWorkflows() {
    const res = await fetch('/api/workflows')
    const json = await readJson(res)
    workflows.value = Array.isArray(json.data) ? json.data : []
    return workflows.value
  }

  function getAppById(id) {
    const workflow = workflows.value.find((w) => w.id === id)
    if (!workflow) return null
    const selected = (workflow.params || [])
      .filter((param) => param.enabled !== false)
      .slice()
      .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
    return {
      id: workflow.id,
      name: workflow.name,
      params: workflow.params || [],
      selectedParams: selected,
      template: {
        prompt: workflow.apiPrompt,
        workflow: workflow.workflowGraph,
        paramsNodes: [],
      },
    }
  }

  async function updateConfig(newConfig = {}) {
    const res = await fetch('/api/config/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newConfig),
    })
    await readJson(res)
    config.value = { ...config.value, ...newConfig }
  }

  async function selectWorkflow(id) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/select`, { method: 'POST' })
    const json = await readJson(res)
    config.value = { ...config.value, activeAppId: id }
    return json.data
  }

  async function extractFromCanvas() {
    const res = await fetch('/api/workflows/extract-current', { method: 'POST' })
    const json = await readJson(res)
    await refreshWorkflows()
    config.value = { ...config.value, activeAppId: json.data.id }
    return json.data
  }

  async function pickWorkflowParams(id, options = {}) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/pick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ openInCanvas: !!options.openInCanvas }),
    })
    const json = await readJson(res)
    await refreshWorkflows()
    return json.data
  }

  async function updateWorkflow(id, patch) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const json = await readJson(res)
    await refreshWorkflows()
    return json.data
  }

  async function duplicateWorkflow(id) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
    })
    const json = await readJson(res)
    await refreshWorkflows()
    config.value = { ...config.value, activeAppId: json.data.id }
    return json.data
  }

  async function previewWorkflowFromCanvas(id) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/preview-from-canvas`, {
      method: 'POST',
    })
    const json = await readJson(res)
    return json.data
  }

  async function refreshWorkflowFromCanvas(id, token) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/update-from-canvas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(token ? { token } : {}),
    })
    const json = await readJson(res)
    await refreshWorkflows()
    return json.data
  }

  async function deleteWorkflow(id) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/delete`, { method: 'POST' })
    await readJson(res)
    await refreshWorkflows()
    if (config.value.activeAppId === id) {
      config.value = { ...config.value, activeAppId: workflows.value[0]?.id || '' }
    }
  }

  async function openInCanvas(id) {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/open`, { method: 'POST' })
    const json = await readJson(res)
    return json.data
  }

  return {
    config,
    workflows,
    isLoading,
    initConfig,
    refreshWorkflows,
    getAppById,
    updateConfig,
    selectWorkflow,
    extractFromCanvas,
    pickWorkflowParams,
    updateWorkflow,
    duplicateWorkflow,
    previewWorkflowFromCanvas,
    refreshWorkflowFromCanvas,
    deleteWorkflow,
    openInCanvas,
  }
})
