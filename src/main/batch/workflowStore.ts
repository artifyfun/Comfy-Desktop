import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export type BatchParamType = 'string' | 'number' | 'boolean'

export interface BatchParam {
  id: string
  key: string
  label: string
  valueType: BatchParamType
  defaultValue: string | number | boolean
  description?: string
  enabled: boolean
  order?: number
}

export interface BatchWorkflow {
  id: string
  name: string
  buildId?: string
  workflowGraph: Record<string, unknown> | null
  apiPrompt: Record<string, { class_type?: string; inputs?: Record<string, unknown> }>
  params: BatchParam[]
  createdAt: string
  updatedAt: string
}

interface WorkflowState {
  activeId: string | null
  workflows: BatchWorkflow[]
}

const emptyState: WorkflowState = { activeId: null, workflows: [] }
let state: WorkflowState | null = null

function storePath(): string {
  return path.join(app.getPath('userData'), 'batch-workflows.json')
}

function load(): WorkflowState {
  if (state) return state
  try {
    const raw = fs.readFileSync(storePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<WorkflowState>
    state = {
      activeId: typeof parsed.activeId === 'string' ? parsed.activeId : null,
      workflows: Array.isArray(parsed.workflows) ? parsed.workflows : []
    }
  } catch {
    state = { ...emptyState, workflows: [] }
  }
  return state
}

function persist(): void {
  const current = load()
  fs.mkdirSync(path.dirname(storePath()), { recursive: true })
  fs.writeFileSync(storePath(), JSON.stringify(current, null, 2), 'utf8')
}

export function extractParams(prompt: BatchWorkflow['apiPrompt']): BatchParam[] {
  const params: BatchParam[] = []
  for (const [nodeId, node] of Object.entries(prompt)) {
    if (!node || typeof node !== 'object' || !node.inputs) continue
    for (const [key, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value) || (value !== null && typeof value === 'object')) continue
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
        continue
      const valueType: BatchParamType =
        typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string'
      const title = node.class_type || 'Node'
      params.push({
        id: nodeId,
        key,
        label: `${title} · ${key}`,
        valueType,
        defaultValue: value,
        enabled: false
      })
    }
  }
  return params
}

export function listWorkflows(): BatchWorkflow[] {
  return load().workflows
}

function paramKey(id: string, key: string): string {
  return `${id}.${key}`
}

function uniqueCopyName(baseName: string, existingNames: Set<string>): string {
  const root = `${baseName} 副本`
  let name = root
  for (let i = 2; existingNames.has(name); i++) name = `${root} (${i})`
  return name
}

export function mergeSelectedParams(
  workflow: BatchWorkflow,
  selected: Array<{ id: string; key: string }>
): BatchWorkflow['params'] {
  const all = [...workflow.params]
  const existing = new Set(all.map((p) => paramKey(String(p.id), p.key)))
  for (const candidate of extractParams(workflow.apiPrompt)) {
    const key = paramKey(String(candidate.id), candidate.key)
    if (!existing.has(key)) {
      all.push(candidate)
      existing.add(key)
    }
  }
  const order = new Map(
    selected.map((item, index) => [paramKey(String(item.id), item.key), index] as const)
  )
  return all.map((param) => {
    const index = order.get(paramKey(String(param.id), param.key))
    if (index === undefined) {
      const { order: _order, ...rest } = param
      return { ...rest, enabled: false }
    }
    return { ...param, enabled: true, order: index }
  })
}

export function duplicateWorkflow(id: string): BatchWorkflow | null {
  const current = load()
  const source = current.workflows.find((w) => w.id === id)
  if (!source) return null
  const now = new Date().toISOString()
  const copy = JSON.parse(JSON.stringify(source)) as BatchWorkflow
  copy.id = randomUUID()
  copy.name = uniqueCopyName(source.name, new Set(current.workflows.map((w) => w.name)))
  copy.createdAt = now
  copy.updatedAt = now
  current.workflows.push(copy)
  current.activeId = copy.id
  persist()
  return copy
}

export interface WorkflowExtractionSnapshot {
  buildId?: string
  workflowGraph: Record<string, unknown> | null
  apiPrompt: BatchWorkflow['apiPrompt']
}

export interface WorkflowRefreshPreview {
  workflowId: string
  schemeName: string
  nodeCountBefore: number
  nodeCountAfter: number
  added: BatchParam[]
  removed: BatchParam[]
  preserved: BatchParam[]
  selectedPreserved: number
  selectedRemoved: number
}

function graphNodeCount(graph: Record<string, unknown> | null): number {
  const nodes = graph?.nodes
  return Array.isArray(nodes) ? nodes.length : 0
}

function carryParamConfig(candidate: BatchParam, previous: BatchParam): BatchParam {
  return {
    ...candidate,
    enabled: previous.enabled,
    description: previous.description,
    valueType: previous.valueType,
    ...(typeof previous.order === 'number' ? { order: previous.order } : {})
  }
}

export function previewWorkflowRefresh(
  id: string,
  extracted: WorkflowExtractionSnapshot
): WorkflowRefreshPreview | null {
  const workflow = load().workflows.find((w) => w.id === id)
  if (!workflow) return null
  const fresh = extractParams(extracted.apiPrompt)
  const old = new Map(workflow.params.map((p) => [paramKey(String(p.id), p.key), p] as const))
  const freshKeys = new Set(fresh.map((p) => paramKey(String(p.id), p.key)))
  const preserved: BatchParam[] = []
  const added: BatchParam[] = []
  for (const candidate of fresh) {
    const previous = old.get(paramKey(String(candidate.id), candidate.key))
    if (previous) preserved.push(carryParamConfig(candidate, previous))
    else added.push(candidate)
  }
  const removed = workflow.params
    .filter((param) => !freshKeys.has(paramKey(String(param.id), param.key)))
    .map((param) => ({ ...param }))
  return {
    workflowId: workflow.id,
    schemeName: workflow.name,
    nodeCountBefore: graphNodeCount(workflow.workflowGraph),
    nodeCountAfter: graphNodeCount(extracted.workflowGraph),
    added,
    removed,
    preserved,
    selectedPreserved: preserved.filter((param) => param.enabled !== false).length,
    selectedRemoved: removed.filter((param) => param.enabled !== false).length
  }
}

export function refreshWorkflowFromCanvas(
  id: string,
  extracted: WorkflowExtractionSnapshot
): { workflow: BatchWorkflow; added: number; removed: number; preserved: number } | null {
  const preview = previewWorkflowRefresh(id, extracted)
  if (!preview) return null
  const workflow = getWorkflow(id)
  if (!workflow) return null
  const old = new Map(workflow.params.map((p) => [paramKey(String(p.id), p.key), p] as const))
  workflow.params = extractParams(extracted.apiPrompt).map((candidate) => {
    const previous = old.get(paramKey(String(candidate.id), candidate.key))
    return previous ? carryParamConfig(candidate, previous) : candidate
  })
  workflow.workflowGraph = extracted.workflowGraph
  workflow.apiPrompt = extracted.apiPrompt
  if (extracted.buildId) workflow.buildId = extracted.buildId
  workflow.updatedAt = new Date().toISOString()
  persist()
  return {
    workflow,
    added: preview.added.length,
    removed: preview.removed.length,
    preserved: preview.preserved.length
  }
}

export function getWorkflow(id: string): BatchWorkflow | null {
  return load().workflows.find((w) => w.id === id) ?? null
}

export function getActiveWorkflow(): BatchWorkflow | null {
  const current = load()
  return current.workflows.find((w) => w.id === current.activeId) ?? null
}

export function setActiveWorkflow(id: string): BatchWorkflow | null {
  const current = load()
  const wf = current.workflows.find((w) => w.id === id) ?? null
  current.activeId = wf ? wf.id : null
  persist()
  return wf
}

export function addWorkflow(input: {
  name: string
  buildId?: string
  workflowGraph: Record<string, unknown> | null
  apiPrompt: BatchWorkflow['apiPrompt']
  params?: BatchParam[]
}): BatchWorkflow {
  const current = load()
  const now = new Date().toISOString()
  const baseName = input.name.trim() || '未命名工作流'
  const existingNames = new Set(current.workflows.map((w) => w.name))
  let name = baseName
  for (let i = 2; existingNames.has(name); i++) name = `${baseName} (${i})`
  const workflow: BatchWorkflow = {
    id: randomUUID(),
    name,
    buildId: input.buildId,
    workflowGraph: input.workflowGraph,
    apiPrompt: input.apiPrompt,
    params: input.params ?? extractParams(input.apiPrompt),
    createdAt: now,
    updatedAt: now
  }
  current.workflows.push(workflow)
  current.activeId = workflow.id
  persist()
  return workflow
}

export function updateWorkflow(
  id: string,
  patch: Partial<Pick<BatchWorkflow, 'name' | 'buildId' | 'params'>>
): BatchWorkflow | null {
  const current = load()
  const wf = current.workflows.find((w) => w.id === id)
  if (!wf) return null
  if (typeof patch.name === 'string' && patch.name.trim()) wf.name = patch.name.trim()
  if (Array.isArray(patch.params)) wf.params = patch.params
  if (patch.buildId !== undefined) wf.buildId = patch.buildId
  wf.updatedAt = new Date().toISOString()
  persist()
  return wf
}

export function deleteWorkflow(id: string): boolean {
  const current = load()
  const index = current.workflows.findIndex((w) => w.id === id)
  if (index < 0) return false
  current.workflows.splice(index, 1)
  if (current.activeId === id) current.activeId = current.workflows[0]?.id ?? null
  persist()
  return true
}
