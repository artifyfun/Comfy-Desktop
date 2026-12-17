<template>
  <a-drawer
    :open="open"
    title="编辑批量方案"
    placement="right"
    :width="760"
    :body-style="{ padding: '0', height: 'calc(100vh - 55px)' }"
    @update:open="handleOpenChange"
  >
    <div v-if="workflow" class="drawer-shell">
      <div class="drawer-scroll">
        <section class="scheme-basic">
          <label class="field-label">方案名称</label>
          <a-input
            v-model:value="nameDraft"
            :maxlength="80"
            placeholder="给方案起一个容易识别的名字"
            size="large"
          />
          <div class="scheme-meta">
            <span>{{ nodeCount }} 个节点</span>
            <span>·</span>
            <span>更新于 {{ formatDate(workflow.updatedAt) }}</span>
          </div>
          <div class="canvas-actions">
            <a-button type="primary" ghost :loading="picking" @click="pickOnCanvas">
              在画布上点选参数
            </a-button>
            <a-button :loading="updating" @click="updateFromCanvas">用当前画布更新</a-button>
            <a-button :loading="opening" @click="openOnCanvas">在画布中打开</a-button>
          </div>
          <p class="canvas-hint">
            「在画布上点选参数」会在 C
            画布打开这个方案的已保存工作流，点击节点输入项即可选中或取消；完成或按 Enter 回到这里。
          </p>
        </section>

        <section class="selected-section">
          <div class="section-head">
            <div class="section-title">
              已选批量参数
              <span class="count-badge">{{ selectedDraft.length }}</span>
            </div>
            <span class="section-note">编号和颜色与画布一致，列表顺序就是批量表单顺序</span>
          </div>

          <div v-if="selectedDraft.length === 0" class="selected-empty">
            还没有选择批量参数。点击上方「在画布上点选参数」，或者在下方候选列表里添加。
          </div>

          <div v-else class="group-list">
            <div v-for="group in groupedSelected" :key="group.id" class="param-group">
              <div class="group-title">
                <span
                  class="group-dot"
                  :style="{ background: colorFor(group.items[0].index) }"
                ></span>
                <span class="group-name">{{ group.title }}</span>
                <span class="group-node">节点 #{{ group.id }}</span>
              </div>
              <div
                v-for="item in group.items"
                :key="`${item.param.id}.${item.param.key}`"
                class="param-row"
              >
                <span class="param-index" :style="{ background: colorFor(item.index) }">
                  {{ item.index + 1 }}
                </span>
                <div class="param-info">
                  <div class="param-label">{{ item.param.label }}</div>
                  <div class="param-key">
                    {{ item.param.key }} · 默认值 {{ previewValue(item.param.defaultValue) }}
                  </div>
                </div>
                <a-input
                  v-model:value="item.param.description"
                  class="alias-input"
                  placeholder="显示名（可选）"
                  size="small"
                />
                <a-select
                  v-model:value="item.param.valueType"
                  class="type-select"
                  size="small"
                  :options="typeOptions"
                />
                <div class="row-actions">
                  <a-tooltip title="上移">
                    <a-button
                      size="small"
                      type="text"
                      :disabled="item.index === 0"
                      @click="moveParam(item.index, -1)"
                    >
                      <template #icon><ArrowUpOutlined /></template>
                    </a-button>
                  </a-tooltip>
                  <a-tooltip title="下移">
                    <a-button
                      size="small"
                      type="text"
                      :disabled="item.index === selectedDraft.length - 1"
                      @click="moveParam(item.index, 1)"
                    >
                      <template #icon><ArrowDownOutlined /></template>
                    </a-button>
                  </a-tooltip>
                  <a-tooltip title="移出批量参数">
                    <a-button size="small" type="text" danger @click="removeParam(item.param)">
                      <template #icon><DeleteOutlined /></template>
                    </a-button>
                  </a-tooltip>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="candidate-section">
          <button
            type="button"
            class="candidate-toggle"
            :aria-expanded="candidatesOpen"
            @click="candidatesOpen = !candidatesOpen"
          >
            <PlusOutlined class="candidate-toggle-icon" />
            <span class="candidate-toggle-label">可添加的输入（{{ unselectedDraft.length }}）</span>
            <span class="toggle-arrow">{{ candidatesOpen ? '收起' : '展开' }}</span>
          </button>
          <div v-if="candidatesOpen" class="candidate-box">
            <a-input
              v-model:value="candidateSearch"
              placeholder="搜索节点名称或参数名"
              allow-clear
              class="candidate-search"
            />
            <div v-if="filteredCandidates.length === 0" class="candidate-empty">
              没有匹配的候选输入
            </div>
            <div v-else class="candidate-list">
              <div
                v-for="param in filteredCandidates"
                :key="`${param.id}.${param.key}`"
                class="candidate-row"
              >
                <div class="candidate-info">
                  <div class="candidate-label">{{ param.label }}</div>
                  <div class="candidate-meta">
                    节点 #{{ param.id }} · {{ param.key }} · 默认值
                    {{ previewValue(param.defaultValue) }}
                  </div>
                </div>
                <a-button size="small" @click="addCandidate(param)">
                  <PlusOutlined />
                  添加
                </a-button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div class="drawer-footer">
        <a-button @click="closeDrawer">关闭</a-button>
        <div class="footer-main">
          <a-button :loading="saving" @click="saveDraft()">保存修改</a-button>
          <a-button type="primary" :loading="saving" @click="saveAndRun"> 保存并批量运行 </a-button>
        </div>
      </div>
    </div>
  </a-drawer>

  <a-modal
    :open="previewOpen"
    title="用当前画布更新方案"
    :width="680"
    :footer="null"
    :mask-closable="!previewApplying"
    :keyboard="!previewApplying"
    :closable="!previewApplying"
    centered
    @cancel="closePreview"
  >
    <div v-if="previewData" class="refresh-preview">
      <div class="preview-target">
        <div class="preview-target-row preview-canvas-row">
          <span class="preview-target-label">读取到的 C 活跃画布</span>
          <strong class="preview-canvas-name">{{ previewData.canvasName }}</strong>
        </div>
        <div class="preview-target-row">
          <span class="preview-target-label">目标方案</span>
          <strong>{{ previewData.schemeName }}</strong>
        </div>
        <div class="preview-target-row">
          <span class="preview-target-label">节点数量</span>
          <strong class="preview-node-change"
            >{{ previewData.nodeCountBefore }} → {{ previewData.nodeCountAfter }}</strong
          >
        </div>
      </div>

      <div class="preview-summary">
        <div class="summary-card preserved">
          <strong>{{ previewData.preserved.length }}</strong>
          <span>保留匹配参数</span>
          <small>其中 {{ previewData.selectedPreserved }} 项已选</small>
        </div>
        <div class="summary-card added">
          <strong>{{ previewData.added.length }}</strong>
          <span>新增候选</span>
          <small>默认不勾选</small>
        </div>
        <div class="summary-card" :class="{ removed: previewData.removed.length > 0 }">
          <strong>{{ previewData.removed.length }}</strong>
          <span>移除参数</span>
          <small v-if="previewData.selectedRemoved > 0"
            >含 {{ previewData.selectedRemoved }} 项已选</small
          >
          <small v-else>没有已选参数丢失</small>
        </div>
      </div>

      <div v-if="previewData.selectedRemoved > 0" class="preview-alert">
        有 {{ previewData.selectedRemoved }} 个已选参数将被移除，它们的显示名、类型和顺序不会保留。
      </div>

      <div
        v-if="previewData.removed.length === 0 && previewData.added.length === 0"
        class="preview-same"
      >
        候选参数没有增减。确认后仍会用当前画布刷新方案保存的图、连接和默认值。
      </div>

      <div class="preview-lists">
        <section v-if="previewData.removed.length > 0" class="preview-section">
          <div class="preview-section-title removed">
            将移除的参数
            <span>{{ previewData.removed.length }}</span>
          </div>
          <div class="preview-list">
            <div
              v-for="param in previewData.removed"
              :key="`removed-${param.id}.${param.key}`"
              class="preview-item"
              :class="{ 'is-selected': param.enabled !== false }"
            >
              <span class="preview-item-tag" :class="{ danger: param.enabled !== false }">
                {{ param.enabled !== false ? '已选，将丢失' : '未选' }}
              </span>
              <div class="preview-item-info">
                <span class="preview-item-name">{{ param.description || param.label }}</span>
                <span class="preview-item-key">节点 #{{ param.id }} · {{ param.key }}</span>
              </div>
            </div>
          </div>
        </section>

        <section v-if="previewData.added.length > 0" class="preview-section">
          <div class="preview-section-title added">
            新增的候选参数
            <span>{{ previewData.added.length }}</span>
          </div>
          <div class="preview-list">
            <div
              v-for="param in previewData.added"
              :key="`added-${param.id}.${param.key}`"
              class="preview-item"
            >
              <span class="preview-item-tag added">新增 · 默认未选</span>
              <div class="preview-item-info">
                <span class="preview-item-name">{{ param.label }}</span>
                <span class="preview-item-key">节点 #{{ param.id }} · {{ param.key }}</span>
              </div>
            </div>
          </div>
        </section>

        <section v-if="previewData.preserved.length > 0" class="preview-section">
          <div class="preview-section-title preserved">
            保留的匹配参数
            <span>{{ previewData.preserved.length }}</span>
          </div>
          <div class="preview-list">
            <div
              v-for="param in previewData.preserved"
              :key="`preserved-${param.id}.${param.key}`"
              class="preview-item"
            >
              <span class="preview-item-tag" :class="{ selected: param.enabled !== false }">
                {{ param.enabled !== false ? '已选 · 保留配置' : '未选 · 保留关闭' }}
              </span>
              <div class="preview-item-info">
                <span class="preview-item-name">{{ param.description || param.label }}</span>
                <span class="preview-item-key">节点 #{{ param.id }} · {{ param.key }}</span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <p class="preview-note">
        确认后会以预览时的画布快照覆盖方案的图、默认值和候选参数；匹配的已选参数保留显示名、类型和顺序。此操作无法撤销。
      </p>
      <div class="preview-footer">
        <a-button :disabled="previewApplying" @click="closePreview">取消，不更新</a-button>
        <a-button
          type="primary"
          :danger="previewData.selectedRemoved > 0"
          :loading="previewApplying"
          @click="applyCanvasUpdate"
        >
          {{ previewData.selectedRemoved > 0 ? '确认覆盖并移除已选参数' : '确认覆盖方案' }}
        </a-button>
      </div>
    </div>
  </a-modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Modal, message } from 'ant-design-vue'
import {
  ArrowUpOutlined,
  ArrowDownOutlined,
  DeleteOutlined,
  PlusOutlined,
} from '@ant-design/icons-vue'
import { useAppStore } from '@/stores/appStore'

const props = defineProps({
  open: { type: Boolean, default: false },
  workflowId: { type: String, default: '' },
})
const emit = defineEmits(['update:open', 'changed', 'run'])

const appStore = useAppStore()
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
const typeOptions = [
  { label: '文本', value: 'string' },
  { label: '数字', value: 'number' },
  { label: '布尔', value: 'boolean' },
]

const nameDraft = ref('')
const draftParams = ref([])
const candidateSearch = ref('')
const candidatesOpen = ref(false)
const saving = ref(false)
const picking = ref(false)
const updating = ref(false)
const opening = ref(false)
const previewOpen = ref(false)
const previewData = ref(null)
const previewApplying = ref(false)

const workflow = computed(
  () => appStore.workflows.find((item) => item.id === props.workflowId) || null,
)
const nodeCount = computed(() => workflow.value?.workflowGraph?.nodes?.length || 0)

const selectedDraft = computed(() =>
  draftParams.value
    .filter((param) => param.enabled !== false)
    .slice()
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)),
)
const unselectedDraft = computed(() => draftParams.value.filter((param) => param.enabled === false))

const groupedSelected = computed(() => {
  const groups = []
  const byId = new Map()
  selectedDraft.value.forEach((param, index) => {
    const id = String(param.id)
    let group = byId.get(id)
    if (!group) {
      group = { id, title: String(param.label || param.key).split(' · ')[0], items: [] }
      byId.set(id, group)
      groups.push(group)
    }
    group.items.push({ param, index })
  })
  return groups
})

const filteredCandidates = computed(() => {
  const needle = candidateSearch.value.trim().toLowerCase()
  if (!needle) return unselectedDraft.value
  return unselectedDraft.value.filter((param) =>
    `${param.label} ${param.key} ${param.id}`.toLowerCase().includes(needle),
  )
})

function colorFor(index) {
  return palette[index % palette.length]
}

function previewValue(value) {
  if (typeof value === 'string') {
    const shown = value.length > 36 ? `${value.slice(0, 36)}…` : value
    return shown ? `「${shown}」` : '「空字符串」'
  }
  return String(value)
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString()
}

function resetDraft(targetWorkflow = workflow.value) {
  if (!targetWorkflow) {
    draftParams.value = []
    nameDraft.value = ''
    return
  }
  nameDraft.value = targetWorkflow.name || ''
  const list = (targetWorkflow.params || []).map((param, index) => ({
    ...param,
    description: param.description || '',
    _origIndex: index,
  }))
  const orderedSelected = list
    .filter((param) => param.enabled !== false)
    .slice()
    .sort(
      (a, b) =>
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a._origIndex - b._origIndex,
    )
  orderedSelected.forEach((param, index) => {
    param.order = index
  })
  list
    .filter((param) => param.enabled === false)
    .forEach((param) => {
      delete param.order
    })
  draftParams.value = list
}

watch(
  () => [props.open, props.workflowId, workflow.value?.updatedAt],
  () => {
    if (props.open) {
      resetDraft()
      candidateSearch.value = ''
      candidatesOpen.value = false
    }
  },
  { immediate: true },
)

function handleOpenChange(value) {
  emit('update:open', value)
}

function closeDrawer() {
  emit('update:open', false)
}

function showError(error) {
  Modal.error({ title: '操作失败', content: error?.message || String(error) })
}

function nextOrder() {
  return (
    selectedDraft.value.reduce(
      (max, param) => Math.max(max, typeof param.order === 'number' ? param.order : -1),
      -1,
    ) + 1
  )
}

function removeParam(param) {
  param.enabled = false
  delete param.order
}

function addCandidate(param) {
  param.enabled = true
  param.order = nextOrder()
}

function moveParam(index, offset) {
  const list = selectedDraft.value
  const target = index + offset
  if (target < 0 || target >= list.length) return
  const current = list[index]
  const other = list[target]
  const swap = current.order
  current.order = other.order
  other.order = swap
}

function cleanedParam(param) {
  const { _origIndex, order, ...rest } = param
  return rest
}

function buildParamsPayload() {
  const selected = selectedDraft.value.map((param, index) => ({
    ...cleanedParam(param),
    enabled: true,
    order: index,
  }))
  const rest = unselectedDraft.value.map((param) => ({
    ...cleanedParam(param),
    enabled: false,
  }))
  return [...selected, ...rest]
}

async function saveDraft(options = {}) {
  if (!workflow.value) return false
  const name = nameDraft.value.trim()
  if (!name) {
    message.warning('请输入方案名称')
    return false
  }
  saving.value = true
  try {
    const updated = await appStore.updateWorkflow(workflow.value.id, {
      name,
      params: buildParamsPayload(),
    })
    resetDraft(updated)
    emit('changed', updated)
    if (!options.silent) message.success('方案已保存')
    return true
  } catch (error) {
    showError(error)
    return false
  } finally {
    saving.value = false
  }
}

async function saveAndRun() {
  const saved = await saveDraft({ silent: true })
  if (!saved) return
  message.success('方案已保存')
  emit('run', workflow.value.id)
}

async function pickOnCanvas() {
  if (!workflow.value || picking.value) return
  const saved = await saveDraft({ silent: true })
  if (!saved) return
  picking.value = true
  try {
    const result = await appStore.pickWorkflowParams(workflow.value.id, { openInCanvas: true })
    if (result.cancelled) {
      message.info('已取消画布点选，方案保持不变')
    } else {
      resetDraft(result.workflow)
      emit('changed', result.workflow)
      const count = (result.workflow?.params || []).filter(
        (param) => param.enabled !== false,
      ).length
      message.success(`已从画布选择 ${count} 个批量参数`)
    }
  } catch (error) {
    showError(error)
  } finally {
    picking.value = false
  }
}

async function updateFromCanvas() {
  if (!workflow.value || updating.value || previewApplying.value) return
  const saved = await saveDraft({ silent: true })
  if (!saved) return
  updating.value = true
  try {
    previewData.value = await appStore.previewWorkflowFromCanvas(workflow.value.id)
    previewOpen.value = true
  } catch (error) {
    showError(error)
  } finally {
    updating.value = false
  }
}

function closePreview() {
  if (previewApplying.value) return
  previewOpen.value = false
  previewData.value = null
}

async function applyCanvasUpdate() {
  if (!workflow.value || !previewData.value || previewApplying.value) return
  previewApplying.value = true
  const snapshot = previewData.value
  try {
    const result = await appStore.refreshWorkflowFromCanvas(workflow.value.id, snapshot.token)
    resetDraft(result.workflow)
    emit('changed', result.workflow)
    previewOpen.value = false
    previewData.value = null
    message.success(
      `已更新画布内容：保留 ${result.preserved} 个参数，新增 ${result.added} 个候选，移除 ${result.removed} 项`,
    )
  } catch (error) {
    previewOpen.value = false
    previewData.value = null
    showError(error)
  } finally {
    previewApplying.value = false
  }
}

async function openOnCanvas() {
  if (!workflow.value || opening.value) return
  opening.value = true
  try {
    await appStore.openInCanvas(workflow.value.id)
    message.success('已在 C 画布中打开方案')
  } catch (error) {
    showError(error)
  } finally {
    opening.value = false
  }
}
</script>

<style scoped>
.drawer-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #141414;
  color: rgba(255, 255, 255, 0.88);
}
.drawer-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 24px;
}
.scheme-basic {
  padding-bottom: 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.09);
}
.field-label {
  display: block;
  margin-bottom: 8px;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.65);
}
.scheme-meta {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.45);
}
.canvas-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}
.canvas-hint {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.48);
}
.selected-section,
.candidate-section {
  margin-top: 20px;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
}
.count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 11px;
  background: rgba(96, 165, 250, 0.18);
  color: #93c5fd;
  font-size: 12px;
}
.section-note {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.42);
}
.selected-empty {
  padding: 26px 18px;
  border: 1px dashed rgba(255, 255, 255, 0.16);
  border-radius: 10px;
  text-align: center;
  font-size: 13px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.5);
  background: rgba(255, 255, 255, 0.025);
}
.group-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.param-group {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.025);
}
.group-title {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  background: rgba(255, 255, 255, 0.045);
  font-size: 13px;
  font-weight: 600;
}
.group-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.group-node {
  font-size: 11px;
  font-weight: 400;
  color: rgba(255, 255, 255, 0.42);
}
.param-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
.param-index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 11px;
  color: #0b1220;
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
}
.param-info {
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.42);
}
.alias-input {
  width: 150px;
  flex-shrink: 0;
}
.type-select {
  width: 86px;
  flex-shrink: 0;
}
.row-actions {
  display: flex;
  gap: 0;
  flex-shrink: 0;
}
.candidate-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  margin: 0;
  padding: 0 4px 0 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #4096ff;
  font: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.15s;
}
.candidate-toggle:hover {
  color: #69b1ff;
}
.candidate-toggle:focus-visible {
  outline: 2px solid rgba(64, 150, 255, 0.7);
  outline-offset: 3px;
}
.candidate-toggle-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 14px;
  line-height: 1;
}
.candidate-toggle-label {
  display: inline-block;
  line-height: 20px;
}
.toggle-arrow {
  display: inline-block;
  margin-left: 3px;
  padding-left: 10px;
  border-left: 1px solid rgba(255, 255, 255, 0.12);
  font-size: 12px;
  line-height: 16px;
  color: rgba(147, 197, 253, 0.76);
}
.candidate-box {
  margin-top: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.02);
}
.candidate-search {
  margin: 10px 12px;
  width: calc(100% - 24px);
}
.candidate-list {
  max-height: 260px;
  overflow-y: auto;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
.candidate-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}
.candidate-row:last-child {
  border-bottom: none;
}
.candidate-info {
  min-width: 0;
}
.candidate-label {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.86);
}
.candidate-meta {
  margin-top: 2px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.42);
}
.candidate-empty {
  padding: 18px;
  text-align: center;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.45);
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
.drawer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 24px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  background: #181818;
}
.footer-main {
  display: flex;
  gap: 10px;
}

.refresh-preview {
  color: rgba(255, 255, 255, 0.88);
}
.preview-target {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.035);
}
.preview-target-row {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}
.preview-canvas-row {
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.preview-target-label {
  width: 144px;
  flex-shrink: 0;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.48);
}
.preview-canvas-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  color: #f8fafc;
}
.preview-node-change {
  color: #93c5fd;
}
.preview-summary {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 14px;
}
.summary-card {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.03);
}
.summary-card strong {
  font-size: 24px;
  line-height: 1.1;
  color: rgba(255, 255, 255, 0.68);
}
.summary-card.preserved strong {
  color: #34d399;
}
.summary-card.added strong {
  color: #60a5fa;
}
.summary-card.removed strong {
  color: #f87171;
}
.summary-card span {
  margin-top: 6px;
  font-size: 13px;
  font-weight: 600;
}
.summary-card small {
  margin-top: 3px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.48);
}
.preview-alert,
.preview-same {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.65;
}
.preview-alert {
  border: 1px solid rgba(248, 113, 113, 0.45);
  background: rgba(248, 113, 113, 0.1);
  color: #fecaca;
}
.preview-same {
  border: 1px solid rgba(96, 165, 250, 0.3);
  background: rgba(96, 165, 250, 0.08);
  color: #bfdbfe;
}
.preview-lists {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(240px, 24vh);
  margin-top: 14px;
  padding-right: 2px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(148, 163, 184, 0.42) transparent;
}
.preview-lists::-webkit-scrollbar {
  width: 6px;
}
.preview-lists::-webkit-scrollbar-track {
  background: transparent;
}
.preview-lists::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: rgba(148, 163, 184, 0.42);
}
.preview-section {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.025);
  flex-shrink: 0;
}
.preview-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.045);
}
.preview-section-title > span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.09);
  font-size: 11px;
}
.preview-section-title.removed {
  color: #fca5a5;
}
.preview-section-title.added {
  color: #93c5fd;
}
.preview-section-title.preserved {
  color: #86efac;
}
.preview-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.065);
}
.preview-item.is-selected {
  background: rgba(248, 113, 113, 0.08);
}
.preview-item-tag {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.64);
  font-size: 11px;
  white-space: nowrap;
}
.preview-item-tag.selected {
  background: rgba(52, 211, 153, 0.14);
  color: #86efac;
}
.preview-item-tag.danger {
  background: rgba(248, 113, 113, 0.18);
  color: #fecaca;
}
.preview-item-tag.added {
  background: rgba(96, 165, 250, 0.16);
  color: #93c5fd;
}
.preview-item-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}
.preview-item-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.9);
}
.preview-item-key {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.42);
}
.preview-note {
  margin: 14px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.5);
}
.preview-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.09);
}
</style>
