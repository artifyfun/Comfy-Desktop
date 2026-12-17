<template>
  <div class="library-page">
    <header class="library-header">
      <div>
        <h1 class="library-title">批量方案</h1>
        <p class="library-subtitle">
          保存好的工作流和批量参数，下次进入直接选择一个方案即可开始批量运行。
        </p>
      </div>
      <div class="header-actions">
        <button
          type="button"
          class="header-action-btn secondary"
          :disabled="loading"
          @click="refreshAll"
        >
          <LoadingOutlined v-if="loading" class="header-action-icon spinner" />
          <ReloadOutlined v-else class="header-action-icon" />
          <span>刷新</span>
        </button>
        <button type="button" class="header-action-btn secondary" @click="goQueue">
          <HistoryOutlined class="header-action-icon" />
          <span>任务队列</span>
          <span v-if="activeQueueCount > 0" class="queue-count">{{ activeQueueCount }}</span>
        </button>
        <button
          type="button"
          class="header-action-btn primary"
          :disabled="extracting"
          @click="createFromCanvas"
        >
          <LoadingOutlined v-if="extracting" class="header-action-icon spinner" />
          <PlusOutlined v-else class="header-action-icon" />
          <span>{{ extracting ? '请在画布上点选参数…' : '从当前画布新建方案' }}</span>
        </button>
      </div>
    </header>

    <div class="library-toolbar">
      <a-input
        v-model:value="search"
        class="search-input"
        placeholder="搜索方案名称、节点或参数…"
        allow-clear
      >
        <template #prefix><SearchOutlined /></template>
      </a-input>
      <span class="toolbar-summary">
        共 {{ appStore.workflows.length }} 个方案 · 已配置 {{ configuredCount }} 个
      </span>
    </div>

    <a-spin :spinning="loading">
      <div v-if="filteredWorkflows.length === 0" class="library-empty">
        <div class="empty-icon">📦</div>
        <h3>{{ appStore.workflows.length === 0 ? '还没有保存的批量方案' : '没有匹配的方案' }}</h3>
        <p v-if="appStore.workflows.length === 0">
          在 C
          画布打开一个工作流后，点击右上角「从当前画布新建方案」。提取一次并选好参数，之后随时可以直接来运行。
        </p>
        <p v-else>换一个关键词试试，或清空搜索框查看全部方案。</p>
        <a-button
          v-if="appStore.workflows.length === 0"
          type="primary"
          :loading="extracting"
          @click="createFromCanvas"
        >
          从当前画布新建方案
        </a-button>
      </div>

      <div v-else class="scheme-grid">
        <article
          v-for="wf in filteredWorkflows"
          :key="wf.id"
          class="scheme-card"
          :class="{ active: wf.id === appStore.config.activeAppId }"
          @click="openEditor(wf)"
        >
          <div class="card-top">
            <div class="card-title-wrap">
              <span v-if="wf.id === appStore.config.activeAppId" class="active-tag">上次选中</span>
              <h2 class="card-title" :title="wf.name">{{ wf.name }}</h2>
            </div>
            <div class="card-tools" @click.stop>
              <a-tooltip title="复制为新方案">
                <a-button
                  type="text"
                  size="small"
                  :loading="copyingId === wf.id"
                  @click="duplicateScheme(wf)"
                >
                  <template #icon><CopyOutlined /></template>
                </a-button>
              </a-tooltip>
              <a-tooltip title="删除方案">
                <a-button type="text" size="small" danger @click="removeScheme(wf)">
                  <template #icon><DeleteOutlined /></template>
                </a-button>
              </a-tooltip>
            </div>
          </div>

          <div class="card-meta">
            <span>{{ wf.workflowGraph?.nodes?.length || 0 }} 个节点</span>
            <span>·</span>
            <span>更新于 {{ formatDate(wf.updatedAt) }}</span>
          </div>

          <div class="param-area">
            <template v-if="selectedParams(wf).length > 0">
              <div class="param-label-row">
                <span class="param-label">批量参数</span>
                <span class="param-count">{{ selectedParams(wf).length }}</span>
              </div>
              <div class="param-chips">
                <span
                  v-for="(param, index) in selectedParams(wf)"
                  :key="`${param.id}.${param.key}`"
                  class="param-chip"
                  :style="chipStyle(index)"
                  :title="`${param.label}（节点 #${param.id} · ${param.key}）`"
                >
                  <b :style="{ background: colorFor(index) }">{{ index + 1 }}</b>
                  {{ param.description || param.key }}
                </span>
              </div>
            </template>
            <div v-else class="no-params">
              尚未选择批量参数，点击「编辑」去画布上点选或从候选中添加。
            </div>
          </div>

          <div class="card-run-status">
            <template v-if="lastRunOf(wf.id)">
              <span class="status-dot" :class="lastRunOf(wf.id).status"></span>
              <span>
                上次运行：{{ runSummary(lastRunOf(wf.id)) }} ·
                {{
                  formatTime(
                    lastRunOf(wf.id).finishedAt ||
                      lastRunOf(wf.id).updatedAt ||
                      lastRunOf(wf.id).createdAt,
                  )
                }}
              </span>
            </template>
            <span v-else class="never-run">尚未运行过</span>
          </div>

          <div class="card-actions" @click.stop>
            <a-button type="primary" :loading="runningId === wf.id" @click="runScheme(wf)">
              <template #icon><PlayCircleOutlined /></template>
              批量运行
            </a-button>
            <a-button @click="openEditor(wf)">
              <template #icon><EditOutlined /></template>
              编辑方案
            </a-button>
            <a-tooltip title="在 C 画布打开已保存的工作流">
              <a-button
                class="canvas-button"
                :loading="openingId === wf.id"
                @click="openSchemeInCanvas(wf)"
              >
                <template #icon><FolderOpenOutlined /></template>
                在画布中打开
              </a-button>
            </a-tooltip>
          </div>
        </article>
      </div>
    </a-spin>

    <WorkflowDrawer v-model:open="drawerOpen" :workflow-id="editingId" @run="runFromDrawer" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Modal, message } from 'ant-design-vue'
import {
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  EditOutlined,
  PlayCircleOutlined,
  FolderOpenOutlined,
  CopyOutlined,
  DeleteOutlined,
  HistoryOutlined,
  LoadingOutlined,
} from '@ant-design/icons-vue'
import { useAppStore } from '@/stores/appStore'
import { useBatchTaskStore } from '@/stores/batchTaskStore'
import WorkflowDrawer from '@/components/WorkflowDrawer/index.vue'

const appStore = useAppStore()
const batchTaskStore = useBatchTaskStore()
const router = useRouter()

const palette = [
  '#60a5fa',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#fb7185',
  '#22d3ee',
  '#fb923c',
]
const search = ref('')
const loading = ref(false)
const extracting = ref(false)
const runningId = ref('')
const openingId = ref('')
const copyingId = ref('')
const drawerOpen = ref(false)
const editingId = ref('')

const activeQueueCount = computed(
  () =>
    batchTaskStore.queue.filter((job) => ['queued', 'running', 'paused'].includes(job.status))
      .length,
)
const configuredCount = computed(
  () => appStore.workflows.filter((wf) => selectedParams(wf).length > 0).length,
)

const filteredWorkflows = computed(() => {
  const needle = search.value.trim().toLowerCase()
  if (!needle) return appStore.workflows
  return appStore.workflows.filter((wf) => {
    if (
      String(wf.name || '')
        .toLowerCase()
        .includes(needle)
    )
      return true
    return (wf.params || []).some((param) =>
      `${param.label || ''} ${param.key || ''} ${param.description || ''} ${param.id || ''}`
        .toLowerCase()
        .includes(needle),
    )
  })
})

function selectedParams(wf) {
  return (wf.params || [])
    .filter((param) => param.enabled !== false)
    .slice()
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
}

function colorFor(index) {
  return palette[index % palette.length]
}

function chipStyle(index) {
  const color = colorFor(index)
  return {
    color: '#f8fafc',
    background: `${color}24`,
    borderColor: `${color}99`,
  }
}

function showError(error) {
  Modal.error({ title: '操作失败', content: error?.message || String(error) })
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString()
}

function formatTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString()
}

function lastRunOf(workflowId) {
  return (
    batchTaskStore.queue
      .filter((job) => job.appId === workflowId)
      .slice()
      .sort(
        (a, b) =>
          new Date(b.finishedAt || b.updatedAt || b.createdAt).getTime() -
          new Date(a.finishedAt || a.updatedAt || a.createdAt).getTime(),
      )[0] || null
  )
}

function runSummary(job) {
  if (!job) return ''
  if (job.status === 'completed') return `${job.success}/${job.total} 成功`
  if (job.status === 'failed') return `${job.failed} 失败 · ${job.success}/${job.total} 成功`
  if (job.status === 'stopped') return `已停止 · ${job.processed}/${job.total}`
  if (job.status === 'running') return `运行中 ${job.processed}/${job.total}`
  if (job.status === 'paused') return `已暂停 ${job.processed}/${job.total}`
  if (job.status === 'queued') return '排队中'
  return job.status
}

async function refreshAll() {
  loading.value = true
  try {
    await Promise.all([appStore.initConfig(), batchTaskStore.fetchQueue()])
  } catch (error) {
    showError(error)
  } finally {
    loading.value = false
  }
}

async function createFromCanvas() {
  if (extracting.value) return
  extracting.value = true
  let created = null
  try {
    created = await appStore.extractFromCanvas()
    message.success(`已从当前画布创建方案「${created.name}」`)
  } catch (error) {
    showError(error)
    extracting.value = false
    return
  }
  try {
    const result = await appStore.pickWorkflowParams(created.id, { openInCanvas: false })
    if (result.cancelled) {
      message.info('已保存方案，你还没有在画布上选择批量参数')
    } else {
      const count = (result.workflow?.params || []).filter(
        (param) => param.enabled !== false,
      ).length
      message.success(`已选择 ${count} 个批量参数`)
    }
  } catch (error) {
    showError(error)
  } finally {
    extracting.value = false
    editingId.value = created.id
    drawerOpen.value = true
  }
}

function openEditor(wf) {
  editingId.value = wf.id
  drawerOpen.value = true
}

async function runScheme(wf) {
  if (runningId.value) return
  runningId.value = wf.id
  try {
    await appStore.selectWorkflow(wf.id)
    drawerOpen.value = false
    await router.push(`/batch/run/${encodeURIComponent(wf.id)}`)
  } catch (error) {
    showError(error)
  } finally {
    runningId.value = ''
  }
}

async function runFromDrawer(id) {
  const wf = appStore.workflows.find((item) => item.id === id)
  if (wf) await runScheme(wf)
}

async function openSchemeInCanvas(wf) {
  if (openingId.value) return
  openingId.value = wf.id
  try {
    await appStore.openInCanvas(wf.id)
    message.success(`已在 C 画布中打开「${wf.name}」`)
  } catch (error) {
    showError(error)
  } finally {
    openingId.value = ''
  }
}

async function duplicateScheme(wf) {
  if (copyingId.value) return
  copyingId.value = wf.id
  try {
    const copy = await appStore.duplicateWorkflow(wf.id)
    message.success(`已复制为「${copy.name}」`)
    editingId.value = copy.id
    drawerOpen.value = true
  } catch (error) {
    showError(error)
  } finally {
    copyingId.value = ''
  }
}

function removeScheme(wf) {
  Modal.confirm({
    title: '删除批量方案',
    content: `确定删除「${wf.name}」吗？方案保存的工作流、参数配置会一起删除；已经入队或正在运行的任务不受影响。`,
    okText: '删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      try {
        await appStore.deleteWorkflow(wf.id)
        if (editingId.value === wf.id) drawerOpen.value = false
        message.success(`已删除「${wf.name}」`)
      } catch (error) {
        showError(error)
      }
    },
  })
}

function goQueue() {
  router.push('/batch/detail')
}

onMounted(async () => {
  loading.value = true
  try {
    await Promise.all([appStore.initConfig(), batchTaskStore.fetchQueue()])
  } catch (error) {
    showError(error)
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.library-page {
  min-height: 100vh;
  padding: 34px 40px 56px;
  box-sizing: border-box;
  background: radial-gradient(circle at 15% 0%, rgba(59, 130, 246, 0.12), transparent 34%), #111318;
  color: rgba(255, 255, 255, 0.9);
}
.library-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 22px;
}
.library-title {
  margin: 0;
  font-size: 30px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: 0.01em;
}
.library-subtitle {
  margin: 8px 0 0;
  font-size: 14px;
  color: rgba(255, 255, 255, 0.55);
}
.header-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
}
.header-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  padding: 0 16px;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 8px;
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    border-color 0.15s,
    background 0.15s,
    color 0.15s,
    box-shadow 0.15s,
    opacity 0.15s;
}
.header-action-btn.secondary {
  border-color: rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.035);
  color: rgba(255, 255, 255, 0.84);
}
.header-action-btn.secondary:hover:not(:disabled) {
  border-color: rgba(96, 165, 250, 0.48);
  background: rgba(96, 165, 250, 0.1);
  color: #fff;
}
.header-action-btn.primary {
  border-color: var(--wb-accent, #1677ff);
  background: var(--wb-accent, #1677ff);
  color: #fff;
  font-weight: 600;
  box-shadow: 0 4px 14px rgba(22, 119, 255, 0.18);
}
.header-action-btn.primary:hover:not(:disabled) {
  border-color: var(--wb-accent-hover, #4096ff);
  background: var(--wb-accent-hover, #4096ff);
}
.header-action-btn:focus-visible {
  outline: 2px solid rgba(96, 165, 250, 0.8);
  outline-offset: 2px;
}
.header-action-btn:disabled {
  opacity: 0.72;
  cursor: default;
}
.header-action-btn.primary:disabled {
  opacity: 0.82;
}
.header-action-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  font-size: 16px;
  line-height: 1;
}
.header-action-icon.spinner {
  animation: header-action-spin 0.9s linear infinite;
}
@keyframes header-action-spin {
  to {
    transform: rotate(360deg);
  }
}
.queue-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 19px;
  height: 19px;
  padding: 0 5px;
  border-radius: 10px;
  background: #3b82f6;
  color: white;
  font-size: 11px;
  font-weight: 600;
}
.library-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}
.search-input {
  width: 360px;
  max-width: 100%;
}
:deep(.search-input.ant-input-affix-wrapper) {
  width: 360px;
  max-width: 100%;
  height: 38px;
  padding: 0 10px 0 12px;
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.035);
  color: rgba(255, 255, 255, 0.88);
  box-shadow: none;
  transition:
    border-color 0.15s,
    background 0.15s,
    box-shadow 0.15s;
}
:deep(.search-input.ant-input-affix-wrapper:hover) {
  border-color: rgba(96, 165, 250, 0.45);
  background: rgba(255, 255, 255, 0.05);
  box-shadow: none;
}
:deep(.search-input.ant-input-affix-wrapper-focused) {
  border-color: #3b82f6 !important;
  background: rgba(255, 255, 255, 0.05);
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2) !important;
}
:deep(.search-input .ant-input) {
  height: 100%;
  padding: 0;
  border: 0 !important;
  border-radius: 0 !important;
  outline: 0;
  background: transparent !important;
  color: rgba(255, 255, 255, 0.88) !important;
  box-shadow: none !important;
  font-size: 13px;
}
:deep(.search-input .ant-input:hover),
:deep(.search-input .ant-input:focus) {
  border: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
}
:deep(.search-input .ant-input::placeholder) {
  color: rgba(255, 255, 255, 0.34);
}
:deep(.search-input .ant-input-prefix) {
  margin-inline-end: 8px;
  color: rgba(255, 255, 255, 0.42);
}
:deep(.search-input .ant-input-prefix .anticon) {
  display: inline-flex;
  align-items: center;
  font-size: 14px;
  line-height: 1;
}
:deep(.search-input .ant-input-suffix) {
  margin-inline-start: 6px;
}
:deep(.search-input .ant-input-clear-icon) {
  color: rgba(255, 255, 255, 0.4);
  font-size: 13px;
}
:deep(.search-input .ant-input-clear-icon:hover) {
  color: rgba(255, 255, 255, 0.78);
}
.toolbar-summary {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.42);
}
.library-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 76px 24px;
  border: 1px dashed rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.025);
  text-align: center;
}
.empty-icon {
  font-size: 42px;
  margin-bottom: 12px;
}
.library-empty h3 {
  margin: 0 0 8px;
  font-size: 19px;
}
.library-empty p {
  max-width: 560px;
  margin: 0 0 20px;
  font-size: 13px;
  line-height: 1.8;
  color: rgba(255, 255, 255, 0.52);
}
.scheme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(390px, 1fr));
  gap: 16px;
}
.scheme-card {
  display: flex;
  flex-direction: column;
  min-height: 228px;
  padding: 18px 18px 16px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.035);
  cursor: pointer;
  transition:
    border-color 0.15s,
    background 0.15s,
    transform 0.15s;
}
.scheme-card:hover {
  border-color: rgba(96, 165, 250, 0.45);
  background: rgba(255, 255, 255, 0.05);
  transform: translateY(-1px);
}
.scheme-card.active {
  border-color: rgba(96, 165, 250, 0.52);
  box-shadow: 0 0 0 1px rgba(96, 165, 250, 0.16);
}
.card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.card-title-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.active-tag {
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(96, 165, 250, 0.18);
  color: #93c5fd;
  font-size: 11px;
  white-space: nowrap;
}
.card-title {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 18px;
  font-weight: 650;
}
.card-tools {
  display: flex;
  gap: 2px;
  flex-shrink: 0;
}
.card-meta {
  display: flex;
  gap: 6px;
  margin-top: 7px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.42);
}
.param-area {
  flex: 1;
  margin-top: 15px;
}
.param-label-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
}
.param-label {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.56);
}
.param-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.09);
  color: rgba(255, 255, 255, 0.76);
  font-size: 11px;
}
.param-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 68px;
  overflow: hidden;
}
.param-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 3px 8px 3px 4px;
  border: 1px solid;
  border-radius: 7px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.5;
}
.param-chip b {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  color: #0b1220;
  font-size: 10px;
  flex-shrink: 0;
}
.no-params {
  padding: 11px 12px;
  border: 1px dashed rgba(255, 255, 255, 0.13);
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.65;
  color: rgba(255, 255, 255, 0.46);
}
.card-run-status {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 20px;
  margin-top: 13px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.52);
}
.never-run {
  color: rgba(255, 255, 255, 0.34);
}
.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #94a3b8;
  flex-shrink: 0;
}
.status-dot.completed {
  background: #34d399;
}
.status-dot.failed,
.status-dot.stopped {
  background: #f87171;
}
.status-dot.running {
  background: #60a5fa;
}
.status-dot.queued,
.status-dot.paused {
  background: #fbbf24;
}
.card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.canvas-button {
  margin-left: auto;
}
@media (max-width: 1080px) {
  .library-page {
    padding: 26px 24px 42px;
  }
  .library-header {
    flex-direction: column;
  }
  .header-actions {
    justify-content: flex-start;
  }
  .library-toolbar {
    flex-direction: column;
    align-items: stretch;
  }
  .search-input {
    width: 100%;
  }
}
</style>
