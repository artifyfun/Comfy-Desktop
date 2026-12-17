import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import * as electron from 'electron'
import {
  randomizeSeedFields,
  runOnce as comfyRunOnce,
  stopExecution,
  freeIfWorkflowChanged,
  forceFreeAndTrack,
  resolveWorkflowKey,
  getComfyOrigin
} from './comfy'
import { sendWebhookNotification, scheduleSystemShutdown } from './systemActions'

export type ComfyPrompt = Record<string, { inputs?: Record<string, unknown> }>

const logger = {
  info: (...args: unknown[]) => console.info('[batch]', ...args),
  warn: (...args: unknown[]) => console.warn('[batch]', ...args),
  error: (...args: unknown[]) => console.error('[batch]', ...args)
}

export interface BatchInputNode {
  id: string | number
  key: string
  category?: string
  valueType?: string
  valueMap?: { key: string; name?: string } | null
  manualValue?: unknown
}

export interface BatchStartOptions {
  prompt: ComfyPrompt
  inputsMapping: BatchInputNode[]
  items: Array<Record<string, unknown>>
  startFrom?: number
  notifyUrl?: string
  autoShutdown?: boolean
  appId?: string
  appName?: string
  comfyOrigin?: string
}

export interface BatchItemResult {
  index: number
  success: boolean
  error?: string
  durationMs: number
  files?: Array<{ filename: string; subfolder?: string; type?: string }>
}

export type BatchJobStatus = 'queued' | 'running' | 'paused' | 'completed' | 'stopped' | 'failed'

export interface QueueConfigPayload {
  autoShutdown?: boolean
  notifyUrl?: string
}

export interface BatchJob {
  id: string
  status: BatchJobStatus
  prompt: ComfyPrompt
  inputsMapping: BatchInputNode[]
  items: Array<Record<string, unknown>>
  startFrom: number
  notifyUrl?: string
  autoShutdown?: boolean
  appId?: string
  appName?: string
  comfyOrigin?: string
  total: number
  processed: number
  success: number
  failed: number
  percent: number
  currentIndex: number
  currentPreview: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
  updatedAt: string
  logs: Array<{ time: string; type: string; message: string }>
  results: BatchItemResult[]
}

export interface BatchStatus {
  id: string
  status: 'running' | 'completed' | 'stopped' | 'failed'
  total: number
  processed: number
  success: number
  failed: number
  percent: number
  currentIndex: number
  currentPreview: string
  startedAt: string
  updatedAt: string
  appId?: string
  appName?: string
  autoShutdown?: boolean
  notifyUrl?: string
  logs: Array<{ time: string; type: string; message: string }>
  results: BatchItemResult[]
}

export interface BatchJobSummary {
  id: string
  status: BatchJobStatus
  appId?: string
  appName?: string
  autoShutdown?: boolean
  notifyUrl?: string
  total: number
  processed: number
  success: number
  failed: number
  percent: number
  currentIndex: number
  currentPreview: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
  updatedAt: string
  logs: Array<{ time: string; type: string; message: string }>
  results: BatchItemResult[]
}

const MAX_LOGS = 500
const MAX_RESULTS = 2000
export const MAX_QUEUED = 20
const MAX_ITEM_POLL_MS = 10 * 60 * 1000

const jobs: BatchJob[] = []
let pumping = false
let executing = false
let manualPaused = false
let resumedJobId: string | null = null
const queueConfig: { autoShutdown: boolean; notifyUrl: string } = {
  autoShutdown: false,
  notifyUrl: ''
}
let autoShutdownHandled = false
let loaded = false
let saveTimer: NodeJS.Timeout | null = null
let freeEnabled = true
let queuePaused = false
let userStopped = false
let sessionFirstFree = true
let sessionAutoShutdown = false

function nowIso(): string {
  return new Date().toISOString()
}

function pushLog(job: BatchJob, type: string, message: string): void {
  job.logs.unshift({ time: new Date().toLocaleTimeString(), type, message })
  if (job.logs.length > MAX_LOGS) job.logs.splice(MAX_LOGS)
}

function trim(job: BatchJob): void {
  if (job.results.length > MAX_RESULTS) job.results.splice(MAX_RESULTS)
}

export function convertValueByType(value: unknown, targetType?: string): unknown {
  switch (targetType) {
    case 'number': {
      const num = Number(value)
      if (Number.isNaN(num)) throw new Error(`Cannot convert "${String(value)}" to number`)
      return num
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value
      const lower = String(value).toLowerCase()
      if (['true', '1', 'yes', 'on'].includes(lower)) return true
      if (['false', '0', 'no', 'off'].includes(lower)) return false
      throw new Error(`Cannot convert "${String(value)}" to boolean`)
    }
    case 'object':
    case 'array': {
      try {
        return JSON.parse(String(value))
      } catch {
        throw new Error(`Cannot convert "${String(value)}" to ${targetType}`)
      }
    }
    case 'string':
    default:
      return typeof value === 'string' ? value : String(value)
  }
}

export function buildItemPrompt(
  base: BatchStartOptions['prompt'],
  inputs: BatchInputNode[],
  data: Record<string, unknown>
): ComfyPrompt {
  const prompt = structuredClone(base)
  randomizeSeedFields(prompt)
  for (const node of inputs) {
    const target = prompt[node.id] as { inputs?: Record<string, unknown> } | undefined
    if (!target?.inputs || !(node.key in target.inputs)) continue
    let value: unknown = target.inputs[node.key]
    if (node.valueMap?.key) {
      const raw = data[node.valueMap.key]
      if (raw !== undefined) {
        try {
          value = convertValueByType(raw, node.valueType)
        } catch (e) {
          logger.warn('batch type conversion failed, fallback to raw', e)
          value = raw
        }
      }
    } else if (node.manualValue !== undefined) {
      value = node.manualValue
    }
    target.inputs[node.key] = value
  }
  return prompt
}

async function runItem(
  comfyOrigin: string,
  prompt: ComfyPrompt
): Promise<{
  ok: boolean
  error?: string
  files?: Array<{ filename: string; subfolder?: string; type?: string }>
}> {
  const outcome = await comfyRunOnce(prompt, comfyOrigin, {
    timeoutMs: MAX_ITEM_POLL_MS,
    shouldAbort: () => manualPaused || !executing,
    abortReason: manualPaused ? 'paused' : 'stopped'
  })
  if (outcome.status === 'success') {
    return { ok: true, files: outcome.files }
  }
  return { ok: false, error: outcome.status === 'error' ? outcome.error : outcome.reason }
}

async function executeJob(job: BatchJob): Promise<'completed' | 'stopped' | 'paused' | 'failed'> {
  executing = true
  try {
    const comfyOrigin = job.comfyOrigin || getComfyOrigin()

    if (job.autoShutdown) sessionAutoShutdown = true

    const isResume = resumedJobId === job.id
    if (isResume) resumedJobId = null

    if (freeEnabled) {
      const wfKey = resolveWorkflowKey(job.appId, job.prompt)
      const isSessionFirst = sessionFirstFree
      sessionFirstFree = false
      try {
        if (isSessionFirst || isResume) {
          await forceFreeAndTrack(comfyOrigin, wfKey)
        } else {
          await freeIfWorkflowChanged(comfyOrigin, wfKey)
        }
      } catch (e) {
        logger.warn('free before batch job failed', e)
        pushLog(job, 'error', `free models failed: ${(e as Error).message}`)
      }
    }

    const processedBase = job.processed
    const items = job.items.slice(processedBase)
    for (let i = 0; i < items.length; i++) {
      if (manualPaused || !executing) return manualPaused ? 'paused' : 'stopped'
      const data = items[i]
      if (!data) continue
      const currentIndex = processedBase + i + 1
      let preview = String(currentIndex)
      try {
        preview = JSON.stringify(data).slice(0, 100)
      } catch {}
      job.currentIndex = currentIndex
      job.currentPreview = `${currentIndex}: ${preview}`
      const t0 = Date.now()
      let prompt: ComfyPrompt
      try {
        prompt = buildItemPrompt(job.prompt, job.inputsMapping, data)
      } catch (e) {
        const message = (e as Error).message
        job.processed = currentIndex
        job.failed++
        job.percent = Math.round((currentIndex / job.total) * 100)
        job.updatedAt = nowIso()
        pushLog(job, 'error', `#${currentIndex} ${message}`)
        job.results.unshift({ index: currentIndex, success: false, error: message, durationMs: 0 })
        trim(job)
        continue
      }
      const res = await runItem(comfyOrigin, prompt)
      const durationMs = Date.now() - t0
      job.processed = currentIndex
      if (res.ok) job.success++
      else job.failed++
      job.percent = Math.round((currentIndex / job.total) * 100)
      job.updatedAt = nowIso()
      pushLog(
        job,
        res.ok ? 'success' : 'error',
        res.ok
          ? `#${currentIndex} ok (${durationMs}ms)`
          : `#${currentIndex} ${res.error ?? 'error'}`
      )
      job.results.unshift({
        index: currentIndex,
        success: res.ok,
        error: res.error,
        durationMs,
        files: res.files
      })
      trim(job)
    }
    return manualPaused ? 'paused' : executing ? 'completed' : 'stopped'
  } catch (e) {
    logger.error('batch job crashed', e)
    pushLog(job, 'error', (e as Error).message)
    return 'failed'
  } finally {
    executing = false
  }
}

async function pump(): Promise<void> {
  if (pumping) return
  if (queuePaused) return
  pumping = true
  try {
    for (;;) {
      const job = jobs.find((j) => j.status === 'queued')
      if (!job) break
      job.status = 'running'
      job.startedAt = nowIso()
      job.updatedAt = nowIso()
      pushLog(job, 'info', 'batch started')
      saveQueueSoon()
      const outcome = await executeJob(job)
      job.updatedAt = nowIso()
      job.currentPreview = ''
      if (outcome === 'paused') {
        job.status = 'paused'
        job.finishedAt = undefined
        pushLog(job, 'info', 'batch paused by user')
        flushQueue()
        break
      }
      job.finishedAt = nowIso()
      if (outcome === 'completed') {
        job.status = 'completed'
        pushLog(
          job,
          'success',
          `done: total=${job.total} success=${job.success} failed=${job.failed}`
        )
        void notifyJob(job)
      } else if (outcome === 'stopped') {
        job.status = 'stopped'
        pushLog(job, 'info', 'batch stopped by user')
      } else {
        job.status = 'failed'
        pushLog(job, 'error', 'batch failed')
      }
      flushQueue()
    }
    if (!jobs.some((j) => ['queued', 'running', 'paused'].includes(j.status))) {
      sessionFirstFree = true
      await finishActionsWhenIdle()
      sessionAutoShutdown = false
    }
  } finally {
    pumping = false
  }
}

async function notifyJob(job: BatchJob): Promise<void> {
  if (!job.notifyUrl || !/^https:\/\//.test(job.notifyUrl)) return
  try {
    const r = await sendWebhookNotification({
      url: job.notifyUrl,
      title: job.appName ? `批量任务完成：${job.appName}` : '批量任务完成',
      body: `total=${job.total} success=${job.success} failed=${job.failed}`
    })
    if ('error' in r) logger.warn('batch notify rejected:', r.error)
  } catch (e) {
    logger.error('batch notify failed', e)
  }
}

async function finishActionsWhenIdle(): Promise<void> {
  if (autoShutdownHandled) return
  autoShutdownHandled = true
  if (userStopped) return
  if (!sessionAutoShutdown) return
  try {
    const r = scheduleSystemShutdown({ delay: 30, force: true })
    if ('error' in r) logger.error('batch shutdown rejected:', r.error)
  } catch (e) {
    logger.error('batch shutdown failed', e)
  }
}

export function getBatchQueueFile(): string {
  if (process.env.BATCH_QUEUE_FILE) return process.env.BATCH_QUEUE_FILE
  const userData =
    typeof electron?.app?.getPath === 'function' ? electron.app.getPath('userData') : ''
  return path.join(userData || os.tmpdir(), 'batch-queue.json')
}

function saveQueueSoon(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void flushQueueAsync()
  }, 2000)
}

async function flushQueueAsync(): Promise<void> {
  const file = getBatchQueueFile()
  try {
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    await fs.promises.writeFile(file, JSON.stringify(jobs), 'utf-8')
  } catch (e) {
    logger.error('save batch queue failed', e)
  }
}

export function flushQueue(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  const file = getBatchQueueFile()
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(jobs), 'utf-8')
  } catch (e) {
    logger.error('save batch queue failed', e)
  }
}

export function loadQueue(): void {
  if (loaded) return
  loaded = true
  const file = getBatchQueueFile()
  try {
    if (!fs.existsSync(file)) return
    const raw = fs.readFileSync(file, 'utf-8')
    const data = JSON.parse(raw) as BatchJob[]
    if (!Array.isArray(data)) return
    jobs.length = 0
    for (const j of data) {
      if (!j || typeof j.id !== 'string' || !Array.isArray(j.items)) continue
      j.logs = Array.isArray(j.logs) ? j.logs : []
      j.results = Array.isArray(j.results) ? j.results : []
      if (j.status === 'running') {
        j.status = 'failed'
        j.logs.unshift({
          time: new Date().toLocaleTimeString(),
          type: 'error',
          message: `应用重启导致中断（实际可能已部分完成，进度 ${j.processed}/${j.total}）`
        })
      }
      jobs.push(j)
    }
    logger.info(`batch queue restored: ${jobs.length} jobs`)
    if (jobs.some((j) => j.status === 'queued')) {
      queuePaused = true
      logger.info('batch queue has queued jobs; paused until manual resume')
    }
  } catch (e) {
    logger.error('load batch queue failed', e)
  }
}

export function getBatchStatus(): BatchStatus | null {
  const job = jobs.find((j) => j.status === 'running')
  if (!job) return null
  return {
    id: job.id,
    status: 'running',
    total: job.total,
    processed: job.processed,
    success: job.success,
    failed: job.failed,
    percent: job.percent,
    currentIndex: job.currentIndex,
    currentPreview: job.currentPreview,
    startedAt: job.startedAt ?? job.createdAt,
    updatedAt: job.updatedAt,
    appId: job.appId,
    appName: job.appName,
    autoShutdown: job.autoShutdown,
    notifyUrl: job.notifyUrl,
    logs: [...job.logs],
    results: [...job.results]
  }
}

export function listBatchQueue(): BatchJobSummary[] {
  return jobs.map((j) => ({
    id: j.id,
    status: j.status,
    appId: j.appId,
    appName: j.appName,
    autoShutdown: j.autoShutdown,
    notifyUrl: j.notifyUrl,
    total: j.total,
    processed: j.processed,
    success: j.success,
    failed: j.failed,
    percent: j.percent,
    currentIndex: j.currentIndex,
    currentPreview: j.currentPreview,
    createdAt: j.createdAt,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    updatedAt: j.updatedAt,
    logs: [...j.logs],
    results: [...j.results]
  }))
}

export function isBatchRunning(): boolean {
  return jobs.some((j) => j.status === 'running')
}

export function setBatchFreeEnabled(enabled: boolean): void {
  freeEnabled = enabled
}

export function isQueuePaused(): boolean {
  return queuePaused
}

export function resumeQueue(): boolean {
  const wasPaused = queuePaused
  queuePaused = false
  manualPaused = false
  if (wasPaused) {
    logger.info('batch queue resumed by user')
    saveQueueSoon()
  }
  void pump()
  return wasPaused
}

export async function startBatch(
  opts: BatchStartOptions
): Promise<{ job: BatchJob; queue: BatchJobSummary[] }> {
  ensureLoaded()
  const activeCount = jobs.filter((j) => ['queued', 'running', 'paused'].includes(j.status)).length
  if (activeCount >= MAX_QUEUED) {
    throw new Error(`batch queue is full (max ${MAX_QUEUED})`)
  }
  if (opts.autoShutdown) autoShutdownHandled = false
  manualPaused = false
  resumedJobId = null
  if (queuePaused) {
    queuePaused = false
    logger.info('batch queue unpaused by new submission')
  }
  userStopped = false
  const startFrom = Math.max(1, opts.startFrom ?? 1)
  const now = nowIso()
  const job: BatchJob = {
    id: randomUUID(),
    status: 'queued',
    prompt: opts.prompt,
    inputsMapping: opts.inputsMapping,
    items: opts.items,
    startFrom,
    notifyUrl: opts.notifyUrl,
    autoShutdown: opts.autoShutdown,
    appId: opts.appId,
    appName: opts.appName,
    comfyOrigin: opts.comfyOrigin,
    total: opts.items.length,
    processed: startFrom - 1,
    success: 0,
    failed: 0,
    percent: 0,
    currentIndex: startFrom - 1,
    currentPreview: '',
    createdAt: now,
    updatedAt: now,
    logs: [],
    results: []
  }
  jobs.push(job)
  saveQueueSoon()
  void pump()
  return { job, queue: listBatchQueue() }
}

export async function rerunBatchJob(
  id: string
): Promise<{ job: BatchJob; queue: BatchJobSummary[] } | null> {
  ensureLoaded()
  const src = jobs.find((j) => j.id === id)
  if (!src) return null
  if (!['completed', 'stopped', 'failed'].includes(src.status)) return null

  const activeCount = jobs.filter((j) => ['queued', 'running', 'paused'].includes(j.status)).length
  if (activeCount >= MAX_QUEUED) {
    throw new Error(`batch queue is full (max ${MAX_QUEUED})`)
  }
  if (src.autoShutdown) autoShutdownHandled = false
  manualPaused = false
  resumedJobId = null
  queuePaused = false
  userStopped = false

  const startFrom = Math.max(1, src.startFrom ?? 1)
  const now = nowIso()
  const job: BatchJob = {
    id: randomUUID(),
    status: 'queued',
    prompt: src.prompt,
    inputsMapping: src.inputsMapping,
    items: src.items,
    startFrom,
    notifyUrl: src.notifyUrl,
    autoShutdown: src.autoShutdown,
    appId: src.appId,
    appName: src.appName,
    comfyOrigin: src.comfyOrigin,
    total: src.items.length,
    processed: startFrom - 1,
    success: 0,
    failed: 0,
    percent: 0,
    currentIndex: startFrom - 1,
    currentPreview: '',
    createdAt: now,
    updatedAt: now,
    logs: [],
    results: []
  }
  jobs.push(job)
  saveQueueSoon()
  void pump()
  return { job, queue: listBatchQueue() }
}

export async function stopBatch(opts?: { stopAll?: boolean }): Promise<BatchStatus | null> {
  userStopped = true
  manualPaused = false
  const active = jobs.find((j) => j.status === 'running')
  if (active) {
    executing = false
    try {
      await stopExecution(active.comfyOrigin || getComfyOrigin())
    } catch (e) {
      logger.error('batch interrupt failed', e)
    }
  }
  if (opts?.stopAll) {
    for (const j of jobs) {
      if (j.status === 'queued' || j.status === 'paused') {
        j.status = 'stopped'
        j.finishedAt = nowIso()
        j.updatedAt = nowIso()
        pushLog(j, 'info', 'cancelled by stopAll')
      }
    }
    saveQueueSoon()
  }
  return getBatchStatus()
}

export async function cancelBatchJob(id: string): Promise<boolean> {
  const idx = jobs.findIndex((j) => j.id === id)
  if (idx === -1) return false
  const j = jobs[idx]
  if (!j) return false
  if (j.status === 'queued' || j.status === 'paused') {
    if (j.status === 'paused') manualPaused = false
    jobs.splice(idx, 1)
    if (queuePaused && !jobs.some((x) => x.status === 'queued')) queuePaused = false
    pushLog(j, 'info', 'cancelled by user')
    saveQueueSoon()
    return true
  }
  if (j.status === 'running') {
    await stopBatch()
    return true
  }
  return false
}

export function clearBatchQueue(): number {
  const removed = jobs.filter(
    (j) => j.status !== 'queued' && j.status !== 'running' && j.status !== 'paused'
  ).length
  if (removed > 0) {
    jobs.splice(
      0,
      jobs.length,
      ...jobs.filter(
        (j) => j.status === 'queued' || j.status === 'running' || j.status === 'paused'
      )
    )
    saveQueueSoon()
  }
  return removed
}

export function deleteBatchJob(id: string): boolean {
  const idx = jobs.findIndex((j) => j.id === id)
  if (idx === -1) return false
  const j = jobs[idx]
  if (!j) return false
  if (j.status === 'running') return false
  if (j.status === 'paused') manualPaused = false
  jobs.splice(idx, 1)
  if (queuePaused && !jobs.some((x) => x.status === 'queued')) queuePaused = false
  saveQueueSoon()
  return true
}

export function moveBatchJob(id: string, toTop = true): boolean {
  const idx = jobs.findIndex((j) => j.id === id && j.status === 'queued')
  if (idx === -1) return false
  const [j] = jobs.splice(idx, 1)
  if (!j) return false
  const firstQueued = jobs.findIndex((x) => x.status === 'queued')
  if (firstQueued === -1) {
    jobs.push(j)
  } else if (toTop) {
    jobs.splice(firstQueued, 0, j)
  } else {
    let last = firstQueued
    for (let i = firstQueued + 1; i < jobs.length; i++) {
      if (jobs[i]?.status === 'queued') last = i
    }
    jobs.splice(last + 1, 0, j)
  }
  saveQueueSoon()
  return true
}

function ensureLoaded(): void {
  if (!loaded) loadQueue()
}

export async function pauseBatch(id?: string): Promise<BatchJob | null> {
  const job = id
    ? jobs.find((j) => j.id === id && j.status === 'running')
    : jobs.find((j) => j.status === 'running')
  if (!job) return null
  manualPaused = true
  executing = false
  try {
    await stopExecution(job.comfyOrigin || getComfyOrigin())
  } catch (e) {
    logger.error('batch pause interrupt failed', e)
  }
  pushLog(job, 'info', 'pausing…')
  saveQueueSoon()
  return job
}

export function resumeBatch(id: string): boolean {
  const job = jobs.find((j) => j.id === id && j.status === 'paused')
  if (!job) return false
  manualPaused = false
  queuePaused = false
  job.status = 'queued'
  job.finishedAt = undefined
  job.updatedAt = nowIso()
  resumedJobId = job.id
  pushLog(job, 'info', 'resumed by user')
  saveQueueSoon()
  void pump()
  return true
}

export function setQueueConfig(cfg: QueueConfigPayload): void {
  if (typeof cfg.autoShutdown === 'boolean') {
    queueConfig.autoShutdown = cfg.autoShutdown
    sessionAutoShutdown = cfg.autoShutdown
    autoShutdownHandled = !cfg.autoShutdown
  }
  if (typeof cfg.notifyUrl === 'string') {
    queueConfig.notifyUrl = cfg.notifyUrl.trim()
  }
  for (const j of jobs) {
    if (j.status === 'queued' || j.status === 'running' || j.status === 'paused') {
      if (typeof cfg.autoShutdown === 'boolean') j.autoShutdown = cfg.autoShutdown
      if (typeof cfg.notifyUrl === 'string') {
        j.notifyUrl = queueConfig.notifyUrl || undefined
      }
    }
  }
  saveQueueSoon()
}

export function getQueueConfig(): { autoShutdown: boolean; notifyUrl: string } {
  return { ...queueConfig }
}

process.on('exit', () => {
  try {
    flushQueue()
  } catch {}
})
