import { randomUUID } from 'node:crypto'

export interface ComfyPromptNode {
  class_type?: string
  inputs?: Record<string, unknown>
}

export type ComfyPrompt = Record<string, ComfyPromptNode>

export interface OutputFile {
  filename: string
  subfolder?: string
  type?: string
}

export type ExecutionOutcome =
  | { status: 'success'; files: OutputFile[]; outputs: Record<string, unknown> }
  | { status: 'error'; error: string }
  | { status: 'aborted'; reason: string }

let defaultOrigin: string | null = null
let lastWorkflowKey: string | null = null

export function setComfyOrigin(origin: string | null): void {
  defaultOrigin = origin ? origin.replace(/\/$/, '') : null
}

export function getComfyOrigin(): string {
  if (!defaultOrigin)
    throw new Error('ComfyUI origin is not available. Start a local ComfyUI build first.')
  return defaultOrigin
}

async function comfyFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 60_000
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(`${getComfyOrigin()}${path}`, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function queuePrompt(prompt: unknown, clientId = randomUUID()): Promise<string> {
  const res = await comfyFetch('/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ prompt, client_id: clientId })
  })
  const raw = await res.text().catch(() => '')
  let json: { prompt_id?: string; error?: unknown; node_errors?: unknown } | null
  try {
    json = raw ? JSON.parse(raw) : null
  } catch {
    json = null
  }
  if (!res.ok) {
    const detail = json?.error ? JSON.stringify(json.error) : raw.slice(0, 400)
    const nodeErrors = json?.node_errors
      ? `; node_errors=${JSON.stringify(json.node_errors).slice(0, 600)}`
      : ''
    throw new Error(`ComfyUI /prompt HTTP ${res.status}: ${detail}${nodeErrors}`)
  }
  if (json?.error) throw new Error(`ComfyUI prompt error: ${JSON.stringify(json.error)}`)
  if (!json?.prompt_id) throw new Error('ComfyUI /prompt response missing prompt_id')
  return json.prompt_id
}

export async function getHistory(promptId: string): Promise<Record<string, unknown> | null> {
  const res = await comfyFetch(`/history/${encodeURIComponent(promptId)}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`ComfyUI /history/${promptId} HTTP ${res.status}`)
  const json = (await res.json()) as Record<string, unknown>
  return (json[promptId] as Record<string, unknown>) ?? null
}

export async function interrupt(): Promise<void> {
  const res = await comfyFetch('/interrupt', { method: 'POST' })
  if (!res.ok) throw new Error(`ComfyUI /interrupt HTTP ${res.status}`)
}

export async function freeMemory(): Promise<void> {
  const res = await comfyFetch('/free', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unload_models: true, free_memory: true })
  })
  if (!res.ok) throw new Error(`ComfyUI /free HTTP ${res.status}`)
}

export async function stopExecution(_origin?: string): Promise<void> {
  if (_origin) setComfyOrigin(_origin)
  await interrupt()
}

export function extractFiles(outputs: Record<string, unknown> | null | undefined): OutputFile[] {
  if (!outputs) return []
  const files: OutputFile[] = []
  const seen = new Set<string>()
  for (const nodeOutput of Object.values(outputs)) {
    if (!nodeOutput || typeof nodeOutput !== 'object') continue
    const record = nodeOutput as Record<string, unknown>
    for (const key of ['images', 'gifs', 'audio', 'video']) {
      const arr = record[key]
      if (!Array.isArray(arr)) continue
      for (const item of arr) {
        const file = item as Partial<OutputFile>
        if (!file?.filename) continue
        const dedupe = `${file.subfolder ?? ''}/${file.filename}`
        if (seen.has(dedupe)) continue
        seen.add(dedupe)
        files.push({ filename: file.filename, subfolder: file.subfolder, type: file.type })
      }
    }
  }
  return files
}

export async function runOnce(
  prompt: ComfyPrompt,
  _origin?: string,
  opts: { timeoutMs?: number; shouldAbort?: () => boolean; abortReason?: string } = {}
): Promise<ExecutionOutcome> {
  if (_origin) setComfyOrigin(_origin)
  const timeout = opts.timeoutMs ?? 600_000
  let promptId: string
  try {
    promptId = await queuePrompt(prompt)
  } catch (e) {
    return { status: 'error', error: (e as Error).message }
  }
  const pollStart = Date.now()
  for (;;) {
    if (opts.shouldAbort?.()) return { status: 'aborted', reason: opts.abortReason ?? 'aborted' }
    if (Date.now() - pollStart > timeout) {
      return {
        status: 'aborted',
        reason: `timeout: no history entry within ${Math.round(timeout / 60000)}min`
      }
    }
    await new Promise((r) => setTimeout(r, 1000))
    let entry: Record<string, unknown> | null
    try {
      entry = await getHistory(promptId)
    } catch (e) {
      return { status: 'error', error: `history poll: ${(e as Error).message}` }
    }
    if (!entry) continue
    const status = entry.status as { status_str?: string } | undefined
    if (status?.status_str === 'error') {
      return { status: 'error', error: JSON.stringify(status).slice(0, 500) }
    }
    const outputs = (entry.outputs as Record<string, unknown> | undefined) ?? {}
    return { status: 'success', outputs, files: extractFiles(outputs) }
  }
}

export function randomSeed(n = 15): number {
  let num = ''
  for (let i = 0; i < n; i++) {
    num +=
      i === 0 ? String(Math.floor(Math.random() * 9 + 1)) : String(Math.floor(Math.random() * 10))
  }
  return Number(num)
}

export function randomizeSeedFields(
  prompt: Record<string, { inputs?: Record<string, unknown> }>
): void {
  for (const node of Object.values(prompt)) {
    const inputs = node?.inputs
    if (!inputs) continue
    for (const key of Object.keys(inputs)) {
      if (key.toLowerCase().includes('seed') && typeof inputs[key] === 'number') {
        inputs[key] = randomSeed()
      }
    }
  }
}

export function resolveWorkflowKey(appId: string | undefined, prompt?: unknown): string {
  if (appId) return `app:${appId}`
  return `prompt:${JSON.stringify(prompt ?? {})}`
}

export async function freeModels(): Promise<void> {
  await freeMemory()
}

export async function freeIfWorkflowChanged(
  _origin: string,
  workflowKey: string
): Promise<boolean> {
  if (_origin) setComfyOrigin(_origin)
  if (lastWorkflowKey === workflowKey) return false
  await freeModels()
  lastWorkflowKey = workflowKey
  return true
}

export async function forceFreeAndTrack(_origin: string, workflowKey: string): Promise<void> {
  if (_origin) setComfyOrigin(_origin)
  await freeModels()
  lastWorkflowKey = workflowKey
}

export function resetWorkflowKey(): void {
  lastWorkflowKey = null
}
