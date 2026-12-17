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
          <a-button type="link" class="candidate-toggle" @click="candidatesOpen = !candidatesOpen">
            <PlusOutlined />
            可添加的输入（{{ unselectedDraft.length }}）
            <span class="toggle-arrow">{{ candidatesOpen ? '收起' : '展开' }}</span>
          </a-button>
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
  if (!workflow.value || updating.value) return
  Modal.confirm({
    title: '用当前画布更新方案',
    content:
      '将读取当前 C 画布的工作流和候选参数。已选参数的勾选、显示名和类型会保留，新增的输入默认不选。',
    okText: '更新方案',
    cancelText: '取消',
    onOk: async () => {
      const saved = await saveDraft({ silent: true })
      if (!saved) return
      updating.value = true
      try {
        const result = await appStore.refreshWorkflowFromCanvas(workflow.value.id)
        resetDraft(result.workflow)
        emit('changed', result.workflow)
        message.success(
          `已更新画布内容：保留 ${result.preserved} 个参数，新增 ${result.added} 个候选，移除 ${result.removed} 项`,
        )
      } catch (error) {
        showError(error)
      } finally {
        updating.value = false
      }
    },
  })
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
  padding-left: 0;
  font-size: 13px;
}
.toggle-arrow {
  margin-left: 8px;
  font-size: 12px;
  opacity: 0.6;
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
</style>
