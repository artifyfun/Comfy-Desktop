import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let tempDir = ''

vi.mock('electron', () => ({
  app: { getPath: () => tempDir }
}))

const samplePrompt = {
  '3': {
    class_type: 'KSampler',
    inputs: { seed: 1, steps: 20, cfg: 8, denoise: true, model: ['4', 0], latent_image: ['5', 0] }
  },
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: { text: 'a cat', clip: ['4', 1] }
  }
}

beforeEach(() => {
  vi.resetModules()
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-workflows-'))
})

afterEach(() => {
  fs.rmSync(tempDir, { recursive: true, force: true })
})

describe('extractParams', () => {
  it('keeps primitive node inputs and skips linked values', async () => {
    const { extractParams } = await import('./workflowStore')
    const params = extractParams(samplePrompt)
    expect(params.map((p) => `${p.id}.${p.key}:${p.valueType}`)).toEqual([
      '3.seed:number',
      '3.steps:number',
      '3.cfg:number',
      '3.denoise:boolean',
      '6.text:string'
    ])
    expect(params.find((p) => p.key === 'text')?.defaultValue).toBe('a cat')
    expect(params.every((p) => p.enabled)).toBe(true)
    expect(params.find((p) => p.key === 'seed')?.label).toBe('KSampler · seed')
  })
})

describe('workflow store', () => {
  it('creates, activates, updates and deletes workflows on disk', async () => {
    const store = await import('./workflowStore')
    const { extractParams } = store
    const first = store.addWorkflow({
      name: 'Cat',
      workflowGraph: { nodes: [] },
      apiPrompt: samplePrompt
    })
    expect(store.getActiveWorkflow()?.id).toBe(first.id)
    expect(first.params).toHaveLength(5)

    const second = store.addWorkflow({
      name: 'Cat',
      workflowGraph: { nodes: [] },
      apiPrompt: samplePrompt,
      params: extractParams(samplePrompt).slice(0, 2)
    })
    expect(second.name).toBe('Cat (2)')
    expect(store.getActiveWorkflow()?.id).toBe(second.id)
    expect(store.setActiveWorkflow(first.id)?.id).toBe(first.id)

    const updated = store.updateWorkflow(first.id, {
      params: first.params.map((p) =>
        p.key === 'text' ? { ...p, enabled: false, description: '提示词' } : p
      )
    })
    expect(updated?.params.find((p) => p.key === 'text')?.enabled).toBe(false)
    expect(updated?.params.find((p) => p.key === 'text')?.description).toBe('提示词')

    expect(store.deleteWorkflow(first.id)).toBe(true)
    expect(store.getActiveWorkflow()?.id).toBe(second.id)
    expect(store.deleteWorkflow('missing')).toBe(false)

    const raw = JSON.parse(fs.readFileSync(path.join(tempDir, 'batch-workflows.json'), 'utf8'))
    expect(raw.workflows).toHaveLength(1)
    expect(raw.activeId).toBe(second.id)
  })

  it('loads an empty state when the file is missing or corrupt', async () => {
    const store = await import('./workflowStore')
    expect(store.listWorkflows()).toEqual([])
    expect(store.getActiveWorkflow()).toBeNull()
    fs.writeFileSync(path.join(tempDir, 'batch-workflows.json'), '{oops')
    vi.resetModules()
    const corrupt = await import('./workflowStore')
    expect(corrupt.listWorkflows()).toEqual([])
  })
})
