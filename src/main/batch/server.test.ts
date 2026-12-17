import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let tempDir = ''

const canvasMocks = {
  extractCurrentWorkflow: vi.fn(),
  openWorkflowInCanvas: vi.fn(),
  findActiveComfyEntry: vi.fn(() => ({ installationId: 'build-1' }))
}

vi.mock('electron', () => ({
  app: {
    getPath: () => tempDir,
    getAppPath: () => process.cwd(),
    isPackaged: false
  }
}))
vi.mock('./canvasBridge', () => canvasMocks)
vi.mock('../apps/localBuild', () => ({
  runningPortOf: (id: string) => (id === 'build-1' ? 8188 : null)
}))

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

  it('extracts the active canvas workflow into saved selectable params', async () => {
    const extracted = await request('/api/workflows/extract-current', 'POST')
    expect(extracted.status).toBe(200)
    const workflow = extracted.json.data
    expect(workflow.name).toBe('猫猫工作流')
    expect(workflow.buildId).toBe('build-1')
    expect(workflow.workflowGraph.nodes).toHaveLength(1)
    expect(workflow.params.map((p: { key: string }) => p.key)).toEqual(['seed', 'steps', 'text'])

    const listed = await request('/api/workflows')
    expect(listed.json.data).toHaveLength(1)
    const cfg = await request('/api/config', 'POST')
    expect(cfg.json.data.activeAppId).toBe(workflow.id)

    const updated = await request(`/api/workflows/${workflow.id}/update`, 'POST', {
      name: '猫猫批量',
      params: workflow.params.map((p: { key: string }) =>
        p.key === 'text' ? { ...p, enabled: false, description: '提示词' } : p
      )
    })
    expect(updated.status).toBe(200)
    expect(updated.json.data.name).toBe('猫猫批量')
    expect(updated.json.data.params.find((p: { key: string }) => p.key === 'text')).toMatchObject({
      enabled: false,
      description: '提示词'
    })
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
  })

  it('deletes a workflow and moves the active selection', async () => {
    const listed = await request('/api/workflows')
    const workflow = listed.json.data[0]
    const deleted = await request(`/api/workflows/${workflow.id}/delete`, 'POST')
    expect(deleted.json.data).toBe(true)
    expect((await request('/api/workflows')).json.data).toEqual([])
  })
})
