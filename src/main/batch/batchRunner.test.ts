import { describe, expect, it, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BatchStartOptions } from './batchRunner'
import type * as BatchRunnerNS from './batchRunner'

const mocks = {
  queuePrompt: vi.fn(),
  getHistory: vi.fn(),
  stopExecution: vi.fn(),
  freeModels: vi.fn(),
  freeIfWorkflowChanged: vi.fn(),
  forceFreeAndTrack: vi.fn(),
  getComfyOrigin: vi.fn(() => 'http://localhost:8188')
}
vi.mock('./comfy', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    queuePrompt: mocks.queuePrompt,
    getHistory: mocks.getHistory,
    stopExecution: mocks.stopExecution,
    freeIfWorkflowChanged: mocks.freeIfWorkflowChanged,
    forceFreeAndTrack: mocks.forceFreeAndTrack,
    getComfyOrigin: mocks.getComfyOrigin,
    runOnce: async (
      prompt: unknown,
      origin: string,
      opts: { timeoutMs?: number; shouldAbort?: () => boolean; abortReason?: string } = {}
    ) => {
      let promptId: string
      try {
        promptId = await mocks.queuePrompt(prompt, undefined, origin)
      } catch (e) {
        return { status: 'error', error: (e as Error).message }
      }
      for (;;) {
        if (opts.shouldAbort?.())
          return { status: 'aborted', reason: opts.abortReason ?? 'aborted' }
        await new Promise((r) => setTimeout(r, 2))
        const entry = (await mocks.getHistory(promptId)) as {
          status?: { status_str?: string }
          outputs?: Record<string, unknown>
        } | null
        if (!entry) continue
        if (entry.status?.status_str === 'error')
          return { status: 'error', error: JSON.stringify(entry.status).slice(0, 500) }
        return { status: 'success', outputs: entry.outputs ?? {}, files: [] }
      }
    }
  }
})
const systemMocks = {
  scheduleSystemShutdown: vi.fn(() => ({ started: true })),
  sendWebhookNotification: vi.fn(async () => ({ status: 200 }))
}
vi.mock('./systemActions', () => systemMocks)
vi.mock('electron', () => ({ app: { getPath: () => '' }, default: { getPath: () => '' } }))

const { buildItemPrompt, convertValueByType } = await import('./batchRunner')
const { randomSeed } = await import('./comfy')

const basePrompt = {
  '1': { class_type: 'KSampler', inputs: { seed: 123, steps: 20 } },
  '2': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'model.safetensors' } },
  '3': { class_type: 'CLIPTextEncode', inputs: { text: 'default' } }
} as const

const mapping = [
  { id: '3', key: 'text', category: 'input', valueType: 'string', valueMap: { key: 'prompt' } },
  { id: '1', key: 'steps', category: 'input', valueType: 'number', valueMap: { key: 'n' } },
  {
    id: '2',
    key: 'ckpt_name',
    category: 'input',
    valueType: 'string',
    manualValue: 'fixed.safetensors'
  }
]

describe('convertValueByType', () => {
  it('converts number/boolean/object', () => {
    expect(convertValueByType('42', 'number')).toBe(42)
    expect(convertValueByType('true', 'boolean')).toBe(true)
    expect(convertValueByType('off', 'boolean')).toBe(false)
    expect(convertValueByType('{"a":1}', 'object')).toEqual({ a: 1 })
    expect(() => convertValueByType('abc', 'number')).toThrow()
    expect(() => convertValueByType('maybe', 'boolean')).toThrow()
  })
})

describe('randomSeed（comfyClient，getSeed 双胞胎合并后）', () => {
  it('returns 15-digit number with non-zero lead', () => {
    for (let i = 0; i < 20; i++) {
      const s = randomSeed()
      expect(String(s)).toHaveLength(15)
      expect(String(s)[0]).not.toBe('0')
    }
  })
})

describe('buildItemPrompt', () => {
  it('does not mutate the base template', () => {
    const before = JSON.stringify(basePrompt)
    buildItemPrompt(basePrompt as never, mapping, { prompt: 'hi', n: 5 })
    expect(JSON.stringify(basePrompt)).toBe(before)
  })

  it('randomizes numeric seed fields', () => {
    const out = buildItemPrompt(basePrompt as never, mapping, {}) as Record<
      string,
      { inputs: Record<string, unknown> }
    >
    const seed = out['1']!.inputs['seed']
    expect(typeof seed).toBe('number')
    expect(seed).not.toBe(123)
  })

  it('merges valueMap with type conversion and manualValue wins when no map', () => {
    const out = buildItemPrompt(basePrompt as never, mapping, {
      prompt: 'hello',
      n: '30'
    }) as Record<string, { inputs: Record<string, unknown> }>
    expect(out['3']!.inputs['text']).toBe('hello')
    expect(out['1']!.inputs['steps']).toBe(30)
    expect(out['2']!.inputs['ckpt_name']).toBe('fixed.safetensors')
  })

  it('keeps template default when mapped field missing from data row', () => {
    const out = buildItemPrompt(basePrompt as never, mapping, {}) as Record<
      string,
      { inputs: Record<string, unknown> }
    >
    expect(out['3']!.inputs['text']).toBe('default')
  })

  it('falls back to raw value on conversion failure', () => {
    const out = buildItemPrompt(basePrompt as never, mapping, { n: 'not-a-number' }) as Record<
      string,
      { inputs: Record<string, unknown> }
    >
    expect(out['1']!.inputs['steps']).toBe('not-a-number')
  })
})

const queueFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bq-')), 'queue.json')

const mkOpts = (over: Partial<BatchStartOptions> = {}): BatchStartOptions => ({
  prompt: basePrompt as never,
  inputsMapping: [],
  items: [{ a: 1 }],
  ...over
})

type BatchRunnerModule = typeof BatchRunnerNS

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 15000,
  intervalMs = 50
): Promise<void> {
  const t0 = Date.now()
  while (!predicate()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

async function settleQueue(mod: BatchRunnerModule): Promise<void> {
  await mod.stopBatch({ stopAll: true })
  await waitFor(() => !mod.isBatchRunning(), 5000, 50)
}

beforeAll(() => {
  process.env.BATCH_QUEUE_FILE = queueFile
})

afterAll(() => {
  delete process.env.BATCH_QUEUE_FILE
})

describe('batch queue engine', () => {
  let lastWfKey: string | null
  let fetchGuard: ReturnType<typeof vi.fn>

  beforeEach(() => {
    lastWfKey = null
    mocks.queuePrompt.mockReset().mockResolvedValue('pid-1')
    mocks.getHistory.mockReset().mockResolvedValue({ status: { status_str: 'success' } })
    mocks.stopExecution.mockReset().mockResolvedValue(undefined)
    mocks.freeModels.mockReset().mockResolvedValue(undefined)
    mocks.freeIfWorkflowChanged
      .mockReset()
      .mockImplementation(async (_origin: string, key: string) => {
        if (lastWfKey === key) return false
        lastWfKey = key
        await mocks.freeModels('http://localhost:8188')
        return true
      })
    mocks.forceFreeAndTrack.mockReset().mockImplementation(async (_origin: string, key: string) => {
      await mocks.freeModels('http://localhost:8188')
      lastWfKey = key
    })
    vi.resetModules()
    fs.rmSync(queueFile, { force: true })
    fetchGuard = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchGuard)
  })

  afterEach(() => {
    vi.stubGlobal('fetch', fetchGuard)
  })

  it('enqueues instead of rejecting when another task is queued', async () => {
    const mod = await import('./batchRunner')
    const r1 = await mod.startBatch(mkOpts({ appId: 'app-a' }))
    const r2 = await mod.startBatch(mkOpts({ appId: 'app-b' }))
    expect(['queued', 'running']).toContain(r1.job.status)
    expect(r2.job.status).toBe('queued')
    expect(mod.listBatchQueue()).toHaveLength(2)
    expect(mod.isBatchRunning()).toBe(true)
    await settleQueue(mod)
  })

  it('session-first job frees unconditionally; different workflows free per job', async () => {
    const mod = await import('./batchRunner')
    const r1 = await mod.startBatch(mkOpts({ appId: 'app-a' }))
    const r2 = await mod.startBatch(mkOpts({ appId: 'app-b' }))
    await waitFor(() =>
      mod
        .listBatchQueue()
        .every((j) => j.status === 'completed' || j.status === 'stopped' || j.status === 'failed')
    )
    const q = mod.listBatchQueue()
    expect(q.find((j) => j.id === r1.job.id)?.status).toBe('completed')
    expect(q.find((j) => j.id === r2.job.id)?.status).toBe('completed')
    expect(mocks.forceFreeAndTrack).toHaveBeenCalledTimes(1)
    expect(mocks.freeIfWorkflowChanged).toHaveBeenCalledTimes(1)
    expect(mocks.freeModels).toHaveBeenCalledTimes(2)
    expect(mocks.queuePrompt).toHaveBeenCalledTimes(2)
  })

  it('second same-workflow job skips free after session-first unconditional free', async () => {
    const mod = await import('./batchRunner')
    await mod.startBatch(mkOpts({ appId: 'same' }))
    await mod.startBatch(mkOpts({ appId: 'same' }))
    await waitFor(() => mod.listBatchQueue().every((j) => j.status === 'completed'))
    expect(mocks.forceFreeAndTrack).toHaveBeenCalledTimes(1)
    expect(mocks.freeIfWorkflowChanged).toHaveBeenCalledTimes(1)
    expect(mocks.freeModels).toHaveBeenCalledTimes(1)
  })

  it('new idle session re-arms unconditional free for first job', async () => {
    const mod = await import('./batchRunner')
    await mod.startBatch(mkOpts({ appId: 'app-x' }))
    await mod.startBatch(mkOpts({ appId: 'app-x' }))
    await waitFor(() => mod.listBatchQueue().every((j) => j.status === 'completed'))
    expect(mocks.freeModels).toHaveBeenCalledTimes(1)
    await mod.startBatch(mkOpts({ appId: 'app-x' }))
    await waitFor(() => mod.listBatchQueue().filter((j) => j.status === 'completed').length === 3)
    expect(mocks.forceFreeAndTrack).toHaveBeenCalledTimes(2)
    expect(mocks.freeModels).toHaveBeenCalledTimes(2)
  })

  it('cancel removes a queued job', async () => {
    const mod = await import('./batchRunner')
    const r1 = await mod.startBatch(mkOpts())
    const r2 = await mod.startBatch(mkOpts())
    const removed = await mod.cancelBatchJob(r2.job.id)
    expect(removed).toBe(true)
    expect(mod.listBatchQueue()).toHaveLength(1)
    expect(mod.listBatchQueue()[0]!.id).toBe(r1.job.id)
    await settleQueue(mod)
  })

  it('stopAll marks queued jobs as stopped', async () => {
    const mod = await import('./batchRunner')
    await mod.startBatch(mkOpts())
    const r2 = await mod.startBatch(mkOpts())
    await mod.stopBatch({ stopAll: true })
    const q = mod.listBatchQueue()
    expect(q.find((j) => j.id === r2.job.id)?.status).toBe('stopped')
    expect(mocks.stopExecution).toHaveBeenCalled()
    await settleQueue(mod)
  })

  it('moveBatchJob brings a queued job to front', async () => {
    const mod = await import('./batchRunner')
    await mod.startBatch(mkOpts())
    const r2 = await mod.startBatch(mkOpts())
    const r3 = await mod.startBatch(mkOpts())
    expect(mod.moveBatchJob(r3.job.id)).toBe(true)
    const queued = mod.listBatchQueue().filter((j) => j.status === 'queued')
    expect(queued[0]!.id).toBe(r3.job.id)
    expect(queued[1]!.id).toBe(r2.job.id)
    await settleQueue(mod)
  })

  it('clear removes finished jobs only', async () => {
    const mod = await import('./batchRunner')
    await mod.startBatch(mkOpts())
    await mod.startBatch(mkOpts())
    await waitFor(() =>
      mod.listBatchQueue().every((j) => j.status !== 'queued' && j.status !== 'running')
    )
    const removed = mod.clearBatchQueue()
    expect(mod.listBatchQueue()).toHaveLength(0)
    expect(removed).toBeGreaterThan(0)
  })

  it('rejects when queue is full', async () => {
    const mod = await import('./batchRunner')
    for (let i = 0; i < mod.MAX_QUEUED; i++) {
      await mod.startBatch(mkOpts())
    }
    await expect(mod.startBatch(mkOpts())).rejects.toThrow(/queue is full/)
    await settleQueue(mod)
  })

  it('loadQueue restores: running marked failed, queued paused until resume', async () => {
    vi.resetModules()
    fs.writeFileSync(
      queueFile,
      JSON.stringify([
        {
          id: 'r1',
          status: 'running',
          startFrom: 1,
          total: 1,
          processed: 0,
          success: 0,
          failed: 0,
          percent: 0,
          currentIndex: 0,
          currentPreview: '',
          createdAt: 'now',
          updatedAt: 'now',
          prompt: {},
          inputsMapping: [],
          items: [],
          logs: [],
          results: []
        },
        {
          id: 'q1',
          status: 'queued',
          startFrom: 1,
          total: 1,
          processed: 0,
          success: 0,
          failed: 0,
          percent: 0,
          currentIndex: 0,
          currentPreview: '',
          createdAt: 'now',
          updatedAt: 'now',
          prompt: {},
          inputsMapping: [],
          items: [{ a: 1 }],
          logs: [],
          results: []
        }
      ])
    )
    const mod2 = await import('./batchRunner')
    mod2.loadQueue()
    const q = mod2.listBatchQueue()
    expect(q.find((j) => j.id === 'r1')?.status).toBe('failed')
    expect(q.find((j) => j.id === 'q1')?.status).toBe('queued')
    expect(mod2.isQueuePaused()).toBe(true)
    expect(mocks.queuePrompt).not.toHaveBeenCalled()
    expect(mod2.resumeQueue()).toBe(true)
    expect(mod2.isQueuePaused()).toBe(false)
    await waitFor(() => mod2.listBatchQueue().find((j) => j.id === 'q1')?.status === 'completed')
    await mod2.stopBatch({ stopAll: true })
  })

  it('new submission unpauses a paused queue', async () => {
    vi.resetModules()
    fs.writeFileSync(
      queueFile,
      JSON.stringify([
        {
          id: 'q1',
          status: 'queued',
          startFrom: 1,
          total: 1,
          processed: 0,
          success: 0,
          failed: 0,
          percent: 0,
          currentIndex: 0,
          currentPreview: '',
          createdAt: 'now',
          updatedAt: 'now',
          prompt: {},
          inputsMapping: [],
          items: [{ a: 1 }],
          logs: [],
          results: []
        }
      ])
    )
    const mod = await import('./batchRunner')
    mod.loadQueue()
    expect(mod.isQueuePaused()).toBe(true)
    await mod.startBatch(mkOpts({ appId: 'new' }))
    expect(mod.isQueuePaused()).toBe(false)
    await waitFor(() =>
      mod.listBatchQueue().every((j) => j.status !== 'queued' && j.status !== 'running')
    )
    await mod.stopBatch({ stopAll: true })
  })

  it('natural completion triggers auto-shutdown once', async () => {
    const mod = await import('./batchRunner')
    systemMocks.scheduleSystemShutdown.mockClear()
    await mod.startBatch(mkOpts({ autoShutdown: true }))
    await waitFor(() => systemMocks.scheduleSystemShutdown.mock.calls.length > 0)
    expect(systemMocks.scheduleSystemShutdown).toHaveBeenCalledTimes(1)
    expect(systemMocks.scheduleSystemShutdown).toHaveBeenCalledWith({ delay: 30, force: true })
  })

  it('manual stop suppresses auto-shutdown', async () => {
    const mod = await import('./batchRunner')
    systemMocks.scheduleSystemShutdown.mockClear()
    await mod.startBatch(mkOpts({ autoShutdown: true }))
    await mod.startBatch(mkOpts())
    await mod.stopBatch({ stopAll: true })
    await waitFor(() =>
      mod.listBatchQueue().every((j) => j.status === 'stopped' || j.status === 'failed')
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(systemMocks.scheduleSystemShutdown).not.toHaveBeenCalled()
  })

  it('residual auto-shutdown job from persistence does not trigger shutdown for new batch', async () => {
    vi.resetModules()
    fs.writeFileSync(
      queueFile,
      JSON.stringify([
        {
          id: 'old',
          status: 'completed',
          autoShutdown: true,
          startFrom: 1,
          total: 1,
          processed: 1,
          success: 1,
          failed: 0,
          percent: 100,
          currentIndex: 1,
          currentPreview: '',
          createdAt: 'now',
          updatedAt: 'now',
          prompt: {},
          inputsMapping: [],
          items: [],
          logs: [],
          results: []
        }
      ])
    )
    const mod = await import('./batchRunner')
    mod.loadQueue()
    systemMocks.scheduleSystemShutdown.mockClear()
    await mod.startBatch(mkOpts({ appId: 'plain' }))
    await waitFor(() =>
      mod.listBatchQueue().every((j) => j.status !== 'queued' && j.status !== 'running')
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(systemMocks.scheduleSystemShutdown).not.toHaveBeenCalled()
  })

  it('pause keeps progress and resume continues from where it stopped', async () => {
    const mod = await import('./batchRunner')
    const r = await mod.startBatch(mkOpts({ items: [{ i: 1 }, { i: 2 }, { i: 3 }] }))
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'running')
    expect(await mod.pauseBatch()).not.toBeNull()
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'paused')
    const paused = mod.listBatchQueue().find((j) => j.id === r.job.id)
    expect(paused?.status).toBe('paused')
    expect(paused && paused.processed >= 0).toBe(true)
    expect(mod.resumeBatch(r.job.id)).toBe(true)
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'completed')
    const done = mod.listBatchQueue().find((j) => j.id === r.job.id)
    expect(done?.processed).toBe(done?.total)
    await settleQueue(mod)
  })

  it('pause returns null when nothing is running; resume false for non-paused job', async () => {
    const mod = await import('./batchRunner')
    expect(await mod.pauseBatch()).toBeNull()
    expect(mod.resumeBatch('nope')).toBe(false)
  })

  it('cancel removes a paused job (dequeue)', async () => {
    const mod = await import('./batchRunner')
    const r = await mod.startBatch(mkOpts())
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'running')
    await mod.pauseBatch()
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'paused')
    expect(await mod.cancelBatchJob(r.job.id)).toBe(true)
    expect(mod.listBatchQueue()).toHaveLength(0)
    const r2 = await mod.startBatch(mkOpts())
    await waitFor(
      () => mod.listBatchQueue().find((j) => j.id === r2.job.id)?.status === 'completed'
    )
    await settleQueue(mod)
  })

  it('delete removes any non-running job (incl. finished records)', async () => {
    const mod = await import('./batchRunner')
    const r1 = await mod.startBatch(mkOpts())
    const r2 = await mod.startBatch(mkOpts())
    expect(mod.deleteBatchJob(r2.job.id)).toBe(true)
    expect(mod.listBatchQueue()).toHaveLength(1)
    await waitFor(() =>
      mod.listBatchQueue().every((j) => j.status !== 'queued' && j.status !== 'running')
    )
    expect(mod.deleteBatchJob(r1.job.id)).toBe(true)
    expect(mod.listBatchQueue()).toHaveLength(0)
  })

  it('delete refuses a running job', async () => {
    const mod = await import('./batchRunner')
    const r = await mod.startBatch(mkOpts())
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'running')
    expect(mod.deleteBatchJob(r.job.id)).toBe(false)
    expect(mod.listBatchQueue()).toHaveLength(1)
    await settleQueue(mod)
  })

  it('resume forces a defensive free (C-UI leftover protection)', async () => {
    const mod = await import('./batchRunner')
    const r = await mod.startBatch(mkOpts({ appId: 'resume-free' }))
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'running')
    expect(mocks.forceFreeAndTrack).toHaveBeenCalledTimes(1)
    await mod.pauseBatch()
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'paused')
    mod.resumeBatch(r.job.id)
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'completed')
    expect(mocks.forceFreeAndTrack).toHaveBeenCalledTimes(2)
    await settleQueue(mod)
  })

  it('setQueueConfig applies shutdown/notify to active jobs and arms shutdown', async () => {
    const mod = await import('./batchRunner')
    systemMocks.scheduleSystemShutdown.mockClear()
    systemMocks.sendWebhookNotification.mockClear()
    await mod.startBatch(mkOpts({ appId: 'a' }))
    await mod.startBatch(mkOpts({ appId: 'b' }))
    mod.setQueueConfig({ autoShutdown: true, notifyUrl: 'https://api.day.app/x' })
    const q = mod.listBatchQueue()
    for (const j of q) {
      expect(j.autoShutdown).toBe(true)
      expect(j.notifyUrl).toBe('https://api.day.app/x')
    }
    await waitFor(() => systemMocks.scheduleSystemShutdown.mock.calls.length > 0)
    expect(systemMocks.scheduleSystemShutdown).toHaveBeenCalledTimes(1)
  })

  it('setQueueConfig re-arms shutdown after a previous session already fired it', async () => {
    const mod = await import('./batchRunner')
    systemMocks.scheduleSystemShutdown.mockClear()
    await mod.startBatch(mkOpts({ autoShutdown: true }))
    await waitFor(() => systemMocks.scheduleSystemShutdown.mock.calls.length > 0)
    expect(systemMocks.scheduleSystemShutdown).toHaveBeenCalledTimes(1)
    mod.setQueueConfig({ autoShutdown: true })
    await mod.startBatch(mkOpts({ appId: 'plain' }))
    await waitFor(() => systemMocks.scheduleSystemShutdown.mock.calls.length >= 2)
    expect(systemMocks.scheduleSystemShutdown).toHaveBeenCalledTimes(2)
  })

  it('setQueueConfig applies config to paused jobs too (resume uses latest values)', async () => {
    const mod = await import('./batchRunner')
    const r = await mod.startBatch(mkOpts({ appId: 'p' }))
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'running')
    await mod.pauseBatch()
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'paused')
    mod.setQueueConfig({ autoShutdown: true, notifyUrl: 'https://api.day.app/paused' })
    const p = mod.listBatchQueue().find((j) => j.id === r.job.id)
    expect(p?.autoShutdown).toBe(true)
    expect(p?.notifyUrl).toBe('https://api.day.app/paused')
    await settleQueue(mod)
  })

  it('resumeBatch unpauses a restart-paused queue (no deadlock)', async () => {
    vi.resetModules()
    fs.writeFileSync(
      queueFile,
      JSON.stringify([
        {
          id: 'q1',
          status: 'queued',
          startFrom: 1,
          total: 1,
          processed: 0,
          success: 0,
          failed: 0,
          percent: 0,
          currentIndex: 0,
          currentPreview: '',
          createdAt: 'now',
          updatedAt: 'now',
          prompt: {},
          inputsMapping: [],
          items: [{ a: 1 }],
          logs: [],
          results: []
        },
        {
          id: 'p1',
          status: 'paused',
          startFrom: 1,
          total: 2,
          processed: 1,
          success: 1,
          failed: 0,
          percent: 50,
          currentIndex: 1,
          currentPreview: '1: {"a":1}',
          createdAt: 'now',
          updatedAt: 'now',
          prompt: {},
          inputsMapping: [],
          items: [{ a: 1 }, { a: 2 }],
          logs: [],
          results: []
        }
      ])
    )
    const mod = await import('./batchRunner')
    mod.loadQueue()
    expect(mod.isQueuePaused()).toBe(true)
    expect(mod.resumeBatch('p1')).toBe(true)
    expect(mod.isQueuePaused()).toBe(false)
    await waitFor(() => mod.listBatchQueue().every((j) => j.status === 'completed'))
    const done = mod.listBatchQueue().find((j) => j.id === 'p1')
    expect(done?.processed).toBe(2)
    expect(done?.success).toBe(2)
    await mod.stopBatch({ stopAll: true })
  })

  it('setQueueConfig autoShutdown=false disarms session shutdown mid-run', async () => {
    const mod = await import('./batchRunner')
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchSpy)
    await mod.startBatch(mkOpts({ autoShutdown: true }))
    mod.setQueueConfig({ autoShutdown: false })
    await waitFor(() =>
      mod.listBatchQueue().every((j) => j.status !== 'queued' && j.status !== 'running')
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/shutdown'))).toBe(false)
    vi.unstubAllGlobals()
  })

  it('rerun clones a finished job with its full config and re-executes it', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchSpy)
    const mod = await import('./batchRunner')
    const opts = mkOpts({
      appId: 'rerun-app',
      appName: 'rerun-name',
      autoShutdown: true,
      notifyUrl: 'https://api.day.app/rerun',
      startFrom: 2,
      items: [{ a: 1 }, { a: 2 }, { a: 3 }]
    })
    const r = await mod.startBatch(opts)
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'completed')
    const rerun = await mod.rerunBatchJob(r.job.id)
    expect(rerun).not.toBeNull()
    expect(rerun!.job.id).not.toBe(r.job.id)
    expect(['queued', 'running']).toContain(rerun!.job.status)
    expect(rerun!.job.appId).toBe('rerun-app')
    expect(rerun!.job.appName).toBe('rerun-name')
    expect(rerun!.job.autoShutdown).toBe(true)
    expect(rerun!.job.notifyUrl).toBe('https://api.day.app/rerun')
    expect(rerun!.job.startFrom).toBe(2)
    expect(rerun!.job.total).toBe(3)
    expect(rerun!.job.processed).toBe(1)
    expect(rerun!.job.success).toBe(0)
    expect(rerun!.job.failed).toBe(0)
    await waitFor(
      () => mod.listBatchQueue().find((j) => j.id === rerun!.job.id)?.status === 'completed'
    )
    const done = mod.listBatchQueue().find((j) => j.id === rerun!.job.id)
    expect(done?.processed).toBe(3)
    await settleQueue(mod)
    vi.unstubAllGlobals()
  }, 20000)

  it('rerun rejects active jobs and unknown ids', async () => {
    const mod = await import('./batchRunner')
    expect(await mod.rerunBatchJob('nope')).toBeNull()
    const r = await mod.startBatch(mkOpts())
    await waitFor(() => mod.listBatchQueue().find((j) => j.id === r.job.id)?.status === 'running')
    expect(await mod.rerunBatchJob(r.job.id)).toBeNull()
    await settleQueue(mod)
  })

  it('rerun rejects when queue is full', async () => {
    vi.resetModules()
    const mkJob = (id: string, status: string, items: Array<Record<string, unknown>>) => ({
      id,
      status,
      startFrom: 1,
      total: items.length,
      processed: status === 'completed' ? items.length : 0,
      success: status === 'completed' ? items.length : 0,
      failed: 0,
      percent: status === 'completed' ? 100 : 0,
      currentIndex: 0,
      currentPreview: '',
      createdAt: 'now',
      updatedAt: 'now',
      prompt: {},
      inputsMapping: [],
      items,
      logs: [],
      results: []
    })
    const jobs = [
      mkJob('done-1', 'completed', [{ a: 1 }]),
      ...Array.from({ length: 20 }, (_, i) => mkJob(`q-${i}`, 'queued', [{ a: 1 }]))
    ]
    fs.writeFileSync(queueFile, JSON.stringify(jobs))
    const mod = await import('./batchRunner')
    mod.loadQueue()
    await expect(mod.rerunBatchJob('done-1')).rejects.toThrow(/queue is full/)
  })

  it('shutdown goes through in-process systemActions mock (never real exec)', async () => {
    systemMocks.scheduleSystemShutdown.mockClear()
    const mod = await import('./batchRunner')
    await mod.startBatch(mkOpts({ autoShutdown: true }))
    await waitFor(() => systemMocks.scheduleSystemShutdown.mock.calls.length > 0)
    expect(systemMocks.scheduleSystemShutdown).toHaveBeenCalledWith({ delay: 30, force: true })
  })
})
