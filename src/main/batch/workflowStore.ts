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
        enabled: true
      })
    }
  }
  return params
}

export function listWorkflows(): BatchWorkflow[] {
  return load().workflows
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
