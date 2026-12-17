<template>
  <div class="workflow-bar">
    <div class="workflow-row">
      <span class="workflow-label">当前工作流</span>
      <a-select
        :value="appStore.config.activeAppId || undefined"
        :options="workflowOptions"
        placeholder="请选择或从 C 画布提取工作流"
        style="min-width: 260px; max-width: 420px"
        :disabled="busy"
        @change="handleSelect"
      />
      <a-button type="primary" :loading="busy" :disabled="busy" @click="handleExtract">
        从 C 画布提取当前工作流
      </a-button>
      <a-button :disabled="!active || busy" :loading="busy" @click="handleOpenInCanvas">
        在画布中打开
      </a-button>
      <a-button :disabled="!active || busy" @click="openParamEditor">
        参数提取（{{ enabledCount }} / {{ active?.params?.length || 0 }}）
      </a-button>
      <a-button danger :disabled="!active || busy" @click="handleDelete">删除</a-button>
    </div>
    <p class="workflow-hint">
      在 C 画布打开目标工作流后，点「从 C
      画布提取当前工作流」；打开「参数提取」勾选需要批量替换的节点输入参数。
      批量页只映射勾选参数；未勾选的输入沿用工作流默认值。
    </p>

    <a-modal
      v-model:open="paramsOpen"
      title="节点输入参数提取"
      width="920px"
      :confirm-loading="saving"
      ok-text="保存参数"
      cancel-text="取消"
      @ok="saveParams"
    >
      <div class="param-toolbar">
        <a-button size="small" @click="setAll(true)">全选</a-button>
        <a-button size="small" @click="setAll(false)">全不选</a-button>
        <span class="param-summary">已勾选 {{ draftEnabledCount }} / {{ draftParams.length }}</span>
      </div>
      <div v-if="draftParams.length === 0" class="param-empty">
        该工作流没有可提取的原始输入参数。
      </div>
      <div v-else class="param-list">
        <div v-for="param in draftParams" :key="`${param.id}.${param.key}`" class="param-row">
          <a-checkbox v-model:checked="param.enabled" />
          <div class="param-name">
            <div class="param-label" :title="param.label">{{ param.label }}</div>
            <div class="param-key">节点 #{{ param.id }} · {{ param.key }}</div>
          </div>
          <a-input
            v-model:value="param.description"
            size="small"
            placeholder="别名（可选）"
            style="width: 190px"
          />
          <a-select
            v-model:value="param.valueType"
            size="small"
            style="width: 110px"
            :options="typeOptions"
          />
        </div>
      </div>
    </a-modal>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { Modal, message } from 'ant-design-vue'
import { useAppStore } from '@/stores/appStore'

const appStore = useAppStore()
const busy = ref(false)
const paramsOpen = ref(false)
const saving = ref(false)
const draftParams = ref([])

const typeOptions = [
  { label: '文本', value: 'string' },
  { label: '数字', value: 'number' },
  { label: '布尔', value: 'boolean' },
]

const workflowOptions = computed(() =>
  appStore.workflows.map((w) => ({ label: w.name, value: w.id })),
)
const active = computed(
  () => appStore.workflows.find((w) => w.id === appStore.config.activeAppId) || null,
)
const enabledCount = computed(() => (active.value?.params || []).filter((p) => p.enabled).length)
const draftEnabledCount = computed(() => draftParams.value.filter((p) => p.enabled).length)

function showError(error) {
  Modal.error({ title: '操作失败', content: error?.message || String(error) })
}

async function runAction(action) {
  if (busy.value) return
  busy.value = true
  try {
    await action()
  } catch (error) {
    showError(error)
  } finally {
    busy.value = false
  }
}

function handleSelect(id) {
  void runAction(async () => {
    await appStore.selectWorkflow(id)
    window.location.reload()
  })
}

function handleExtract() {
  void runAction(async () => {
    const workflow = await appStore.extractFromCanvas()
    message.success(`已从画布提取工作流：${workflow.name}（${workflow.params.length} 个候选输入）`)
    setTimeout(() => window.location.reload(), 500)
  })
}

function handleOpenInCanvas() {
  if (!active.value) return
  void runAction(async () => {
    await appStore.openInCanvas(active.value.id)
    message.success('已切换到 C 画布并打开工作流')
  })
}

function openParamEditor() {
  if (!active.value) return
  draftParams.value = (active.value.params || []).map((p) => ({
    ...p,
    description: p.description || '',
  }))
  paramsOpen.value = true
}

function setAll(enabled) {
  draftParams.value = draftParams.value.map((p) => ({ ...p, enabled }))
}

async function saveParams() {
  if (!active.value) return
  saving.value = true
  try {
    await appStore.updateWorkflow(active.value.id, {
      params: draftParams.value.map((p) => ({ ...p, description: p.description || '' })),
    })
    paramsOpen.value = false
    message.success('参数配置已保存')
    setTimeout(() => window.location.reload(), 400)
  } catch (error) {
    showError(error)
  } finally {
    saving.value = false
  }
}

function handleDelete() {
  if (!active.value) return
  Modal.confirm({
    title: '删除工作流',
    content: `确定删除「${active.value.name}」的批量配置吗？`,
    okText: '删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: () =>
      runAction(async () => {
        await appStore.deleteWorkflow(active.value.id)
        window.location.reload()
      }),
  })
}
</script>

<style scoped>
.workflow-bar {
  margin: 0 0 18px;
  padding: 16px 18px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
}
.workflow-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.workflow-label {
  font-size: 14px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.9);
}
.workflow-hint {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.55);
}
.param-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.param-summary {
  font-size: 12px;
  opacity: 0.7;
}
.param-empty {
  padding: 30px 0;
  text-align: center;
  opacity: 0.65;
}
.param-list {
  max-height: 520px;
  overflow: auto;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
}
.param-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.param-row:last-child {
  border-bottom: none;
}
.param-name {
  flex: 1;
  min-width: 0;
}
.param-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.param-key {
  margin-top: 2px;
  font-size: 11px;
  opacity: 0.55;
}
</style>
