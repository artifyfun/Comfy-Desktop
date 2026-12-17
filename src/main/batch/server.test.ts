import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let tempDir = ''

const canvasMocks = vi.hoisted(() => ({
  extractCurrentWorkflow: vi.fn(),
  openWorkflowInCanvas: vi.fn(),
  pickParametersOnCanvas: vi.fn(),
  findActiveComfyEntry: vi.fn(() => ({ installationId: 'build-1' }))
}))

const runtimeMocks = vi.hoisted(() => ({
  currentComfyOrigin: vi.fn(() => 'http://127.0.0.1:8188'),
  ensureComfyRuntime: vi.fn(async () => ({
    origin: 'http://127.0.0.1:8188',
    installationId: 'build-1'
  }))
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => tempDir,
    getAppPath: () => process.cwd(),
    isPackaged: false
  }
}))
vi.mock('./canvasBridge', () => canvasMocks)
vi.mock('./runtime', () => runtimeMocks)
vi.mock('./window', () => ({ getBatchWindow: () => null }))

const sampleExtraction = {
  name: '猫猫工作流',
  buildId: 'build-1',
  workflowGraph: { nodes: [{ id: 1, type: 'KSampler' }], links: [] },
  apiPrompt: {
    '3': { class_type: 'KSampler', inputs: { seed: 1, steps: 20, model: ['4', 0] } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a cat' } }
  }
}

let origin = ''

async function request(pathName: string, method = 'GET', body?: unknown) {
  const res = await fetch(`${origin}${pathName}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return {
    status: res.status,
    json: (await res.json()) as { success: boolean; data?: any; message?: string }
  }
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-server-'))
  const mod = await import('./server')
  const started = await mod.startBatchServer()
  origin = started.origin
})

afterAll(async () => {
  const mod = await import('./server')
  await mod.stopBatchServer()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

beforeEach(() => {
  canvasMocks.extractCurrentWorkflow.mockReset().mockResolvedValue(sampleExtraction)
  canvasMocks.openWorkflowInCanvas.mockReset().mockResolvedValue({ opened: true })
  canvasMocks.pickParametersOnCanvas.mockReset()
  runtimeMocks.ensureComfyRuntime.mockReset().mockResolvedValue({
    origin: 'http://127.0.0.1:8188',
    installationId: 'build-1'
  })
})

describe('batch server workflow API', () => {
  it('starts with an empty workflow list and active ComfyUI origin', async () => {
    const cfg = await request('/api/config', 'POST')
    expect(cfg.status).toBe(200)
    expect(cfg.json.success).toBe(true)
    expect(cfg.json.data.workflows).toEqual([])
    expect(cfg.json.data.activeAppId).toBe('')
    expect(cfg.json.data.comfyHost).toBe('http://127.0.0.1:8188')
    expect(cfg.json.data.serverHost).toBe(origin)
  })

  it('extracts the active canvas workflow into saved unselected candidates', async () => {
    const extracted = await request('/api/workflows/extract-current', 'POST')
    expect(extracted.status).toBe(200)
    const workflow = extracted.json.data
    expect(workflow.name).toBe('猫猫工作流')
    expect(workflow.buildId).toBe('build-1')
    expect(workflow.workflowGraph.nodes).toHaveLength(1)
    expect(workflow.params.map((p: { key: string }) => p.key)).toEqual(['seed', 'steps', 'text'])
    expect(workflow.params.every((p: { enabled: boolean }) => !p.enabled)).toBe(true)

    const listed = await request('/api/workflows')
    expect(listed.json.data).toHaveLength(1)
    const cfg = await request('/api/config', 'POST')
    expect(cfg.json.data.activeAppId).toBe(workflow.id)

    const updated = await request(`/api/workflows/${workflow.id}/update`, 'POST', {
      name: '猫猫批量',
      params: workflow.params.map((p: { key: string }) =>
        p.key === 'seed'
          ? { ...p, enabled: true, description: '随机种子', order: 0 }
          : p.key === 'text'
            ? { ...p, enabled: true, description: '提示词', order: 1 }
            : p
      )
    })
    expect(updated.status).toBe(200)
    expect(updated.json.data.name).toBe('猫猫批量')
    expect(updated.json.data.params.find((p: { key: string }) => p.key === 'text')).toMatchObject({
      enabled: true,
      description: '提示词',
      order: 1
    })
  })

  it('merges canvas picks in click order and leaves the draft untouched when cancelled', async () => {
    const listed = await request('/api/workflows')
    const workflow = listed.json.data[0]
    canvasMocks.pickParametersOnCanvas.mockResolvedValueOnce({
      cancelled: false,
      selected: [
        { id: '6', key: 'text' },
        { id: '3', key: 'seed' }
      ]
    })
    const picked = await request(`/api/workflows/${workflow.id}/pick`, 'POST', {})
    expect(picked.status).toBe(200)
    expect(picked.json.data.cancelled).toBe(false)
    const params = picked.json.data.workflow.params
    expect(params.find((p: { key: string }) => p.key === 'text')).toMatchObject({
      enabled: true,
      order: 0,
      description: '提示词'
    })
    expect(params.find((p: { key: string }) => p.key === 'seed')).toMatchObject({
      enabled: true,
      order: 1,
      description: '随机种子'
    })
    expect(params.find((p: { key: string }) => p.key === 'steps')?.enabled).toBe(false)

    canvasMocks.pickParametersOnCanvas.mockResolvedValueOnce({ cancelled: true, selected: [] })
    const cancelled = await request(`/api/workflows/${workflow.id}/pick`, 'POST', {})
    expect(cancelled.json.data.cancelled).toBe(true)
    expect(
      cancelled.json.data.workflow.params.find((p: { key: string }) => p.key === 'text')?.order
    ).toBe(0)

    canvasMocks.pickParametersOnCanvas.mockResolvedValueOnce({ cancelled: true, selected: [] })
    const reopened = await request(`/api/workflows/${workflow.id}/pick`, 'POST', {
      openInCanvas: true
    })
    expect(reopened.json.success).toBe(true)
    expect(canvasMocks.openWorkflowInCanvas).toHaveBeenCalledTimes(1)
    expect(canvasMocks.openWorkflowInCanvas.mock.calls[0]![0].id).toBe(workflow.id)
  })

  it('updates the saved graph from canvas while preserving matching parameter settings', async () => {
    const listed = await request('/api/workflows')
    const workflow = listed.json.data[0]
    canvasMocks.extractCurrentWorkflow.mockResolvedValueOnce({
      name: '画布新名字',
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 3 }, { id: 6 }, { id: 8 }], links: [] },
      apiPrompt: {
        '3': { class_type: 'KSampler', inputs: { seed: 99, steps: 30, model: ['4', 0] } },
        '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a dog' } },
        '8': { class_type: 'Note', inputs: { note: 'hello' } }
      }
    })
    const refreshed = await request(`/api/workflows/${workflow.id}/update-from-canvas`, 'POST')
    expect(refreshed.status).toBe(200)
    expect(refreshed.json.data.preserved).toBe(3)
    expect(refreshed.json.data.added).toBe(1)
    expect(refreshed.json.data.removed).toBe(0)
    expect(refreshed.json.data.workflow.name).toBe('猫猫批量')
    expect(refreshed.json.data.workflow.workflowGraph.nodes).toHaveLength(3)
    const params = refreshed.json.data.workflow.params
    expect(params.find((p: { key: string }) => p.key === 'seed')).toMatchObject({
      defaultValue: 99,
      enabled: true,
      description: '随机种子',
      order: 1
    })
    expect(params.find((p: { key: string }) => p.key === 'text')).toMatchObject({
      defaultValue: 'a dog',
      enabled: true,
      description: '提示词',
      order: 0
    })
    expect(params.find((p: { key: string }) => p.key === 'note')?.enabled).toBe(false)
  })

  it('previews removals without saving and applies the exact snapshot after confirmation', async () => {
    const listed = await request('/api/workflows')
    const workflow = listed.json.data[0]
    const previewExtraction = {
      name: '另一活跃画布',
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 3 }, { id: 9 }], links: [] },
      apiPrompt: {
        '3': { class_type: 'KSampler', inputs: { seed: 123 } },
        '9': { class_type: 'CLIPTextEncode', inputs: { text: 'brand new' } }
      }
    }
    canvasMocks.extractCurrentWorkflow.mockResolvedValueOnce(previewExtraction)
    const preview = await request(`/api/workflows/${workflow.id}/preview-from-canvas`, 'POST')
    expect(preview.status).toBe(200)
    expect(preview.json.data).toMatchObject({
      workflowId: workflow.id,
      schemeName: '猫猫批量',
      canvasName: '另一活跃画布',
      nodeCountBefore: 3,
      nodeCountAfter: 2,
      selectedPreserved: 1,
      selectedRemoved: 1
    })
    expect(typeof preview.json.data.token).toBe('string')
    expect(preview.json.data.preserved.map((p: { key: string }) => p.key)).toEqual(['seed'])
    expect(preview.json.data.preserved[0]).toMatchObject({
      defaultValue: 123,
      enabled: true,
      description: '随机种子',
      order: 1
    })
    expect(
      preview.json.data.added.map((p: { key: string; enabled: boolean }) => [p.key, p.enabled])
    ).toEqual([['text', false]])
    expect(preview.json.data.removed.map((p: { key: string }) => p.key).sort()).toEqual([
      'note',
      'steps',
      'text'
    ])
    expect(preview.json.data.removed.find((p: { key: string }) => p.key === 'text')).toMatchObject({
      enabled: true,
      description: '提示词'
    })
    expect((await request('/api/workflows')).json.data[0]).toEqual(listed.json.data[0])

    canvasMocks.extractCurrentWorkflow.mockResolvedValueOnce({
      name: '确认前被切换的另一个画布',
      buildId: 'build-other',
      workflowGraph: { nodes: [{ id: 77 }] },
      apiPrompt: { '77': { class_type: 'Note', inputs: { note: 'wrong tab' } } }
    })
    const applied = await request(`/api/workflows/${workflow.id}/update-from-canvas`, 'POST', {
      token: preview.json.data.token
    })
    expect(applied.status).toBe(200)
    expect(applied.json.data).toMatchObject({ preserved: 1, added: 1, removed: 3 })
    expect(canvasMocks.extractCurrentWorkflow).toHaveBeenCalledTimes(1)
    expect(applied.json.data.workflow.name).toBe('猫猫批量')
    expect(applied.json.data.workflow.buildId).toBe('build-1')
    expect(applied.json.data.workflow.apiPrompt['9'].inputs.text).toBe('brand new')
    expect(applied.json.data.workflow.apiPrompt['6']).toBeUndefined()
    expect(
      applied.json.data.workflow.params.map((p: { id: string; key: string }) => `${p.id}.${p.key}`)
    ).toEqual(['3.seed', '9.text'])
    expect(applied.json.data.workflow.params[0]).toMatchObject({
      defaultValue: 123,
      enabled: true,
      description: '随机种子',
      order: 1
    })
    const reused = await request(`/api/workflows/${workflow.id}/update-from-canvas`, 'POST', {
      token: preview.json.data.token
    })
    expect(reused.status).toBe(409)
    expect(reused.json.message).toContain('重新预览')
    const invalid = await request(`/api/workflows/${workflow.id}/update-from-canvas`, 'POST', {
      token: 'not-a-preview'
    })
    expect(invalid.status).toBe(409)
  })

  it('duplicates a workflow as a new saved scheme', async () => {
    const listed = await request('/api/workflows')
    const workflow = listed.json.data[0]
    const copied = await request(`/api/workflows/${workflow.id}/duplicate`, 'POST')
    expect(copied.status).toBe(200)
    expect(copied.json.data.id).not.toBe(workflow.id)
    expect(copied.json.data.name).toBe('猫猫批量 副本')
    expect(copied.json.data.params).toHaveLength(2)
    expect((await request('/api/workflows')).json.data).toHaveLength(2)
    expect((await request('/api/config', 'POST')).json.data.activeAppId).toBe(copied.json.data.id)
    expect((await request('/api/workflows/missing/duplicate', 'POST')).status).toBe(404)
  })

  it('opens a saved workflow in the canvas through the official opener', async () => {
    const listed = await request('/api/workflows')
    const workflow = listed.json.data[0]
    const opened = await request(`/api/workflows/${workflow.id}/open`, 'POST')
    expect(opened.status).toBe(200)
    expect(opened.json.success).toBe(true)
    expect(canvasMocks.openWorkflowInCanvas).toHaveBeenCalledTimes(1)
    expect(canvasMocks.openWorkflowInCanvas.mock.calls[0]![0]).toMatchObject({
      id: workflow.id,
      name: workflow.name,
      buildId: 'build-1'
    })

    canvasMocks.openWorkflowInCanvas.mockResolvedValueOnce({
      opened: false,
      error: '没有可用的本地 ComfyUI 构建'
    })
    const refused = await request(`/api/workflows/${workflow.id}/open`, 'POST')
    expect(refused.status).toBe(400)
    expect(refused.json.success).toBe(false)
    expect(refused.json.message).toContain('ComfyUI')
  })

  it('returns a readable error when the canvas cannot be extracted', async () => {
    canvasMocks.extractCurrentWorkflow.mockRejectedValueOnce(
      new Error('没有正在运行的本地 ComfyUI 实例')
    )
    const res = await request('/api/workflows/extract-current', 'POST')
    expect(res.status).toBe(500)
    expect(res.json.success).toBe(false)
    expect(res.json.message).toContain('ComfyUI')
    expect((await request('/api/workflows/does-not-exist/open', 'POST')).status).toBe(404)
    expect((await request('/api/workflows/does-not-exist/pick', 'POST', {})).status).toBe(404)
    expect((await request('/api/workflows/does-not-exist/update-from-canvas', 'POST')).status).toBe(
      404
    )
    expect(
      (await request('/api/workflows/does-not-exist/preview-from-canvas', 'POST')).status
    ).toBe(404)
  })

  it('reports runtime startup failure before a batch starts', async () => {
    const workflow = (await request('/api/workflows')).json.data[0]
    runtimeMocks.ensureComfyRuntime.mockRejectedValueOnce(new Error('无法启动本地 ComfyUI'))
    const res = await request('/api/batch/start', 'POST', {
      appId: workflow.id,
      prompt: workflow.apiPrompt,
      inputsMapping: [],
      items: [{ note: 'hello' }]
    })
    expect(res.status).toBe(400)
    expect(res.json.success).toBe(false)
    expect(res.json.message).toContain('无法启动本地 ComfyUI')
    expect(runtimeMocks.ensureComfyRuntime).toHaveBeenCalledWith(
      expect.objectContaining({ id: workflow.id })
    )
  })

  it('deletes workflows and moves the active selection', async () => {
    const listed = await request('/api/workflows')
    for (const workflow of listed.json.data) {
      const deleted = await request(`/api/workflows/${workflow.id}/delete`, 'POST')
      expect(deleted.json.data).toBe(true)
    }
    expect((await request('/api/workflows')).json.data).toEqual([])
  })
})
