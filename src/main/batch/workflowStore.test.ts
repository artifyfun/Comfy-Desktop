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
  it('keeps primitive node inputs unselected and skips linked values', async () => {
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
    expect(params.every((p) => !p.enabled)).toBe(true)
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
        p.key === 'text'
          ? { ...p, enabled: true, description: '提示词' }
          : p.key === 'seed'
            ? { ...p, enabled: true, order: 0 }
            : p
      )
    })
    expect(updated?.params.find((p) => p.key === 'text')?.enabled).toBe(true)
    expect(updated?.params.find((p) => p.key === 'text')?.description).toBe('提示词')

    expect(store.deleteWorkflow(first.id)).toBe(true)
    expect(store.getActiveWorkflow()?.id).toBe(second.id)
    expect(store.deleteWorkflow('missing')).toBe(false)

    const raw = JSON.parse(fs.readFileSync(path.join(tempDir, 'batch-workflows.json'), 'utf8'))
    expect(raw.workflows).toHaveLength(1)
    expect(raw.activeId).toBe(second.id)
  })

  it('merges picked canvas params into ordered selected params without losing config', async () => {
    const store = await import('./workflowStore')
    const first = store.addWorkflow({
      name: 'Cat',
      workflowGraph: { nodes: [] },
      apiPrompt: samplePrompt
    })
    store.updateWorkflow(first.id, {
      params: store
        .mergeSelectedParams(first, [{ id: '3', key: 'seed' }])
        .map((p) =>
          p.key === 'seed' ? { ...p, description: '随机种子', valueType: 'string' as const } : p
        )
    })
    const workflow = store.getWorkflow(first.id)!
    const params = store.mergeSelectedParams(workflow, [
      { id: '6', key: 'text' },
      { id: '3', key: 'seed' },
      { id: '9', key: 'missing' }
    ])
    expect(params.filter((p) => p.enabled).map((p) => `${p.id}.${p.key}:${p.order}`)).toEqual([
      '3.seed:1',
      '6.text:0'
    ])
    expect(params.find((p) => p.key === 'seed')).toMatchObject({
      description: '随机种子',
      valueType: 'string'
    })
    expect(params.find((p) => p.key === 'steps')?.enabled).toBe(false)
    expect(params.find((p) => p.key === 'steps')?.order).toBeUndefined()
  })

  it('duplicates a workflow with a unique copy name and independent data', async () => {
    const store = await import('./workflowStore')
    const first = store.addWorkflow({
      name: 'Cat',
      workflowGraph: { nodes: [] },
      apiPrompt: samplePrompt
    })
    const copy = store.duplicateWorkflow(first.id)!
    expect(copy.id).not.toBe(first.id)
    expect(copy.name).toBe('Cat 副本')
    expect(store.getActiveWorkflow()?.id).toBe(copy.id)
    expect(copy.params).toEqual(first.params)
    expect(copy.params).not.toBe(first.params)
    const secondCopy = store.duplicateWorkflow(first.id)!
    expect(secondCopy.name).toBe('Cat 副本 (2)')
    expect(store.listWorkflows()).toHaveLength(3)
    expect(store.duplicateWorkflow('missing')).toBeNull()
  })

  it('refreshes graph from canvas while preserving matching parameter config', async () => {
    const store = await import('./workflowStore')
    const first = store.addWorkflow({
      name: '保留名称',
      buildId: 'old-build',
      workflowGraph: { nodes: [{ id: 1 }] },
      apiPrompt: samplePrompt
    })
    store.updateWorkflow(first.id, {
      params: store.extractParams(samplePrompt).map((p) => {
        if (p.key === 'seed') {
          return { ...p, enabled: true, description: '随机种子', valueType: 'string', order: 0 }
        }
        if (p.key === 'text') return { ...p, enabled: false, description: '提示词', order: 1 }
        return p
      })
    })
    const freshPrompt = {
      '3': {
        class_type: 'KSampler',
        inputs: { seed: 99, steps: 30, cfg: 8, model: ['4', 0], latent_image: ['5', 0] }
      },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a dog', clip: ['4', 1] } },
      '8': { class_type: 'Note', inputs: { note: 'hello' } }
    }
    const refreshed = store.refreshWorkflowFromCanvas(first.id, {
      buildId: 'new-build',
      workflowGraph: { nodes: [{ id: 3 }, { id: 6 }, { id: 8 }] },
      apiPrompt: freshPrompt
    })!
    expect(refreshed).not.toBeNull()
    expect(refreshed.added).toBe(1)
    expect(refreshed.removed).toBe(1)
    expect(refreshed.preserved).toBe(4)
    expect(refreshed.workflow.name).toBe('保留名称')
    expect(refreshed.workflow.buildId).toBe('new-build')
    expect(refreshed.workflow.workflowGraph?.nodes).toHaveLength(3)
    expect(refreshed.workflow.apiPrompt['3']!.inputs!.seed).toBe(99)
    expect(refreshed.workflow.params.find((p) => p.key === 'seed')).toMatchObject({
      defaultValue: 99,
      enabled: true,
      description: '随机种子',
      valueType: 'string',
      order: 0
    })
    expect(refreshed.workflow.params.find((p) => p.key === 'text')).toMatchObject({
      defaultValue: 'a dog',
      enabled: false,
      description: '提示词',
      order: 1
    })
    expect(refreshed.workflow.params.find((p) => p.key === 'note')?.enabled).toBe(false)
    expect(refreshed.workflow.params.some((p) => p.key === 'denoise')).toBe(false)
    expect(
      store.refreshWorkflowFromCanvas('missing', { apiPrompt: freshPrompt, workflowGraph: null })
    ).toBeNull()
  })

  it('previews added, preserved and removed params without changing the saved workflow', async () => {
    const store = await import('./workflowStore')
    const oldPrompt = {
      '3': { class_type: 'KSampler', inputs: { seed: 99, steps: 30 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a dog' } },
      '8': { class_type: 'Note', inputs: { note: 'hello' } }
    }
    const first = store.addWorkflow({
      name: '保留名称',
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 3 }, { id: 6 }, { id: 8 }] },
      apiPrompt: oldPrompt
    })
    store.updateWorkflow(first.id, {
      params: store.extractParams(oldPrompt).map((p) => {
        if (p.key === 'seed') {
          return { ...p, enabled: true, description: '随机种子', valueType: 'string', order: 1 }
        }
        if (p.key === 'text') return { ...p, enabled: true, description: '提示词', order: 0 }
        return p
      })
    })
    const workflow = store.getWorkflow(first.id)!
    const before = JSON.stringify(workflow)
    const extracted = {
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 3 }, { id: 9 }] },
      apiPrompt: {
        '3': { class_type: 'KSampler', inputs: { seed: 123 } },
        '9': { class_type: 'CLIPTextEncode', inputs: { text: 'new prompt' } }
      }
    }
    const preview = store.previewWorkflowRefresh(workflow.id, extracted)!
    expect(preview.schemeName).toBe('保留名称')
    expect(preview.nodeCountBefore).toBe(3)
    expect(preview.nodeCountAfter).toBe(2)
    expect(preview.preserved.map((p) => p.key)).toEqual(['seed'])
    expect(preview.selectedPreserved).toBe(1)
    expect(preview.added.map((p) => `${p.id}.${p.key}:${p.enabled}`)).toEqual(['9.text:false'])
    expect(preview.removed.map((p) => p.key).sort()).toEqual(['note', 'steps', 'text'])
    expect(preview.selectedRemoved).toBe(1)
    expect(preview.removed.find((p) => p.key === 'text')).toMatchObject({
      enabled: true,
      description: '提示词',
      order: 0
    })
    expect(preview.preserved[0]).toMatchObject({
      defaultValue: 123,
      enabled: true,
      description: '随机种子',
      valueType: 'string',
      order: 1
    })
    expect(JSON.stringify(store.getWorkflow(workflow.id))).toBe(before)
    expect(
      store.previewWorkflowRefresh('missing', {
        workflowGraph: { nodes: [] },
        apiPrompt: {}
      })
    ).toBeNull()

    const refreshed = store.refreshWorkflowFromCanvas(workflow.id, extracted)!
    expect(refreshed.added).toBe(1)
    expect(refreshed.removed).toBe(3)
    expect(refreshed.preserved).toBe(1)
    expect(refreshed.workflow.params.map((p) => `${p.id}.${p.key}:${p.enabled}`)).toEqual([
      '3.seed:true',
      '9.text:false'
    ])
    expect(refreshed.workflow.params[0]).toMatchObject({
      defaultValue: 123,
      description: '随机种子',
      valueType: 'string',
      order: 1
    })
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
