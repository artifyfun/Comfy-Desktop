import { beforeEach, describe, expect, it, vi } from 'vitest'

const { comfyWindows, openMock } = vi.hoisted(() => ({
  comfyWindows: new Map(),
  openMock: vi.fn()
}))

vi.mock('../host/registry', () => ({
  comfyWindows,
  getLastFocusedInstallationId: () => 'build-1'
}))
vi.mock('../apps/openInComfy', () => ({ openEmbeddedWorkflow: openMock }))

const { extractCurrentWorkflow, openWorkflowInCanvas } = await import('./canvasBridge')

function fakeEntry(executeResult: unknown) {
  const executeJavaScript = vi.fn().mockResolvedValue(executeResult)
  return {
    installationId: 'build-1',
    comfyView: { webContents: { isDestroyed: () => false, executeJavaScript } }
  }
}

beforeEach(() => {
  comfyWindows.clear()
  openMock.mockReset().mockResolvedValue({ opened: true })
})

describe('canvasBridge', () => {
  it('reads graphToPrompt from the focused local ComfyUI window', async () => {
    const entry = fakeEntry(
      JSON.stringify({
        name: '猫猫工作流',
        output: { '3': { class_type: 'KSampler', inputs: { seed: 1 } } },
        workflow: { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
      })
    )
    comfyWindows.set(1, entry)
    const extracted = await extractCurrentWorkflow()
    expect(extracted).toEqual({
      name: '猫猫工作流',
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 1, type: 'KSampler' }], links: [] },
      apiPrompt: { '3': { class_type: 'KSampler', inputs: { seed: 1 } } }
    })
    const script = entry.comfyView.webContents.executeJavaScript.mock.calls[0]![0] as string
    expect(script).toContain('graphToPrompt')
    const fakeWindow = {
      app: {
        graph: {},
        graphToPrompt: vi.fn().mockResolvedValue({
          output: { '3': { class_type: 'KSampler', inputs: { seed: 1 } } },
          workflow: { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
        }),
        extensionManager: {
          workflow: { activeWorkflow: { name: '猫猫工作流', changeTracker: { activeState: null } } }
        }
      }
    }
    const raw = await new Function('window', `return ${script}`)(fakeWindow)
    expect(JSON.parse(raw)).toMatchObject({
      name: '猫猫工作流',
      output: { '3': { inputs: { seed: 1 } } }
    })
  })

  it('reports a clear error when no local ComfyUI window is open', async () => {
    await expect(extractCurrentWorkflow()).rejects.toThrow('没有正在运行的本地 ComfyUI 实例')
  })

  it('reports canvas extraction errors', async () => {
    comfyWindows.set(1, fakeEntry(JSON.stringify({ error: '当前窗口没有可用的 ComfyUI 工作流' })))
    await expect(extractCurrentWorkflow()).rejects.toThrow('当前窗口没有可用的 ComfyUI 工作流')
    comfyWindows.clear()
    comfyWindows.set(2, fakeEntry(JSON.stringify({ name: '空', output: {} })))
    await expect(extractCurrentWorkflow()).rejects.toThrow('当前画布没有可提取的工作流')
  })

  it('opens a graph workflow in the canvas through the official opener', async () => {
    const workflow = {
      id: 'wf-1',
      name: '猫猫工作流',
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 1, type: 'KSampler' }], links: [] },
      apiPrompt: { '3': { inputs: { seed: 1 } } },
      params: [],
      createdAt: '',
      updatedAt: ''
    }
    const res = await openWorkflowInCanvas(workflow)
    expect(res).toEqual({ opened: true })
    expect(openMock).toHaveBeenCalledWith(
      { where: 'local', build: 'build-1' },
      { format: 'graph', data: workflow.workflowGraph },
      '猫猫工作流'
    )
  })

  it('falls back to the active window build and API prompt format', async () => {
    comfyWindows.set(1, fakeEntry('{}'))
    const workflow = {
      id: 'wf-2',
      name: 'API',
      workflowGraph: null,
      apiPrompt: { '3': { inputs: { seed: 1 } } },
      params: [],
      createdAt: '',
      updatedAt: ''
    }
    await openWorkflowInCanvas(workflow)
    expect(openMock).toHaveBeenCalledWith(
      { where: 'local', build: 'build-1' },
      { format: 'api', data: workflow.apiPrompt },
      'API'
    )
    comfyWindows.clear()
    const res = await openWorkflowInCanvas({ ...workflow, buildId: undefined })
    expect(res).toEqual({ opened: false, error: '没有可用的本地 ComfyUI 构建' })
  })
})
