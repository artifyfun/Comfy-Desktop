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

const { extractCurrentWorkflow, openWorkflowInCanvas, pickParametersOnCanvas } =
  await import('./canvasBridge')

function fakeEntry(executeResult: unknown) {
  const executeJavaScript = vi.fn().mockResolvedValue(executeResult)
  return {
    installationId: 'build-1',
    comfyView: { webContents: { isDestroyed: () => false, executeJavaScript, focus: vi.fn() } }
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

  it('enters the in-canvas picker with existing selections and returns selected params in order', async () => {
    const entry = fakeEntry(
      JSON.stringify({
        cancelled: false,
        selected: [
          { id: '6', key: 'text' },
          { id: '3', key: 'seed' }
        ]
      })
    )
    comfyWindows.set(1, entry)
    const workflow = {
      id: 'wf-pick',
      name: '猫猫工作流',
      buildId: 'build-1',
      workflowGraph: { nodes: [{ id: 3 }, { id: 6 }], links: [] },
      apiPrompt: { '3': { inputs: { seed: 1 } }, '6': { inputs: { text: 'a cat' } } },
      params: [
        {
          id: '3',
          key: 'seed',
          label: 'KSampler · seed',
          valueType: 'number' as const,
          defaultValue: 1,
          enabled: true,
          order: 1
        },
        {
          id: '6',
          key: 'text',
          label: 'CLIPTextEncode · text',
          valueType: 'string' as const,
          defaultValue: 'a cat',
          enabled: true,
          order: 0
        },
        {
          id: '3',
          key: 'steps',
          label: 'KSampler · steps',
          valueType: 'number' as const,
          defaultValue: 20,
          enabled: false
        }
      ],
      createdAt: '',
      updatedAt: ''
    }
    const picked = await pickParametersOnCanvas(workflow)
    expect(picked).toEqual({
      cancelled: false,
      selected: [
        { id: '6', key: 'text' },
        { id: '3', key: 'seed' }
      ]
    })
    const script = entry.comfyView.webContents.executeJavaScript.mock.calls[0]![0] as string
    expect(script).toContain('processWidgetClick')
    expect(script).toContain('artify-batch-picker-toolbar')
    expect(script).toContain('data-artify-picker-widget')
    const initial = script.match(/var input = (\{.*?\});/)
    expect(initial).not.toBeNull()
    const parsed = JSON.parse(initial![1]!)
    expect(parsed.selected).toEqual([
      { id: '6', key: 'text' },
      { id: '3', key: 'seed' }
    ])
    expect(parsed.candidates).toHaveLength(3)
  })

  it('reports picker cancellation and missing canvas errors', async () => {
    comfyWindows.set(1, fakeEntry(JSON.stringify({ cancelled: true, selected: [] })))
    const workflow = {
      id: 'wf-pick',
      name: '猫猫工作流',
      buildId: 'build-1',
      workflowGraph: null,
      apiPrompt: { '3': { inputs: { seed: 1 } } },
      params: [
        {
          id: '3',
          key: 'seed',
          label: 'KSampler · seed',
          valueType: 'number' as const,
          defaultValue: 1,
          enabled: false
        }
      ],
      createdAt: '',
      updatedAt: ''
    }
    expect(await pickParametersOnCanvas(workflow)).toEqual({ cancelled: true, selected: [] })
    comfyWindows.clear()
    await expect(pickParametersOnCanvas(workflow)).rejects.toThrow(
      '没有正在运行的本地 ComfyUI 实例'
    )
    comfyWindows.set(1, fakeEntry('{"error":"当前窗口没有可用的 ComfyUI 工作流"}'))
    await expect(pickParametersOnCanvas(workflow)).rejects.toThrow(
      '当前窗口没有可用的 ComfyUI 工作流'
    )
    await expect(pickParametersOnCanvas({ ...workflow, params: [] })).rejects.toThrow(
      '没有可批量替换的输入参数'
    )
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
