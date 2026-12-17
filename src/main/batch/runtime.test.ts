import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  focused: null as string | null,
  windows: new Map<number, unknown>(),
  sessions: new Map<string, unknown>(),
  ports: new Map<string, number>(),
  builds: [] as Array<{
    id: string
    name: string
    version: string | null
    port: number | null
    starting: boolean
    lastLaunchedAt: number
  }>
}))

const launchMock = vi.hoisted(() => vi.fn())

vi.mock('../host/registry', () => ({
  comfyWindows: state.windows,
  getLastFocusedInstallationId: () => state.focused
}))
vi.mock('../lib/ipc/shared', () => ({ _runningSessions: state.sessions }))
vi.mock('../apps/localComfy', () => ({ launchOnce: launchMock }))
vi.mock('../apps/localBuild', () => ({
  runningPortOf: (id: string) => state.ports.get(id) ?? null,
  usableLocalBuilds: async () => state.builds
}))

const { currentComfyOrigin, ensureComfyRuntime } = await import('./runtime')

const workflow = {
  id: 'wf-1',
  name: 'Cat',
  buildId: 'build-1',
  workflowGraph: { nodes: [] },
  apiPrompt: {},
  params: [],
  createdAt: '',
  updatedAt: ''
}

function build(id: string, port: number | null, lastLaunchedAt = 0) {
  return { id, name: `Build ${id}`, version: '1', port, starting: false, lastLaunchedAt }
}

beforeEach(() => {
  state.focused = null
  state.windows.clear()
  state.sessions.clear()
  state.ports.clear()
  state.builds = []
  launchMock.mockReset()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true }))
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('batch runtime', () => {
  it('finds an active window or a headless running session origin', () => {
    expect(currentComfyOrigin()).toBeNull()
    state.windows.set(1, {
      installationId: 'build-window',
      comfyView: { webContents: { isDestroyed: () => false } }
    })
    state.ports.set('build-window', 8188)
    expect(currentComfyOrigin()).toBe('http://127.0.0.1:8188')

    state.windows.clear()
    state.ports.clear()
    state.sessions.set('build-console', {
      port: 8190,
      mode: 'console',
      installationId: 'build-console'
    })
    state.ports.set('build-console', 8190)
    expect(currentComfyOrigin()).toBe('http://127.0.0.1:8190')
  })

  it('reuses the saved workflow build when its local runtime is already running', async () => {
    state.ports.set('build-1', 8188)
    const runtime = await ensureComfyRuntime(workflow)
    expect(runtime).toEqual({ origin: 'http://127.0.0.1:8188', installationId: 'build-1' })
    expect(launchMock).not.toHaveBeenCalled()
  })

  it('launches the saved workflow build and waits until HTTP is ready', async () => {
    state.builds = [build('build-1', null, 10)]
    launchMock.mockImplementation(async (id: string) => {
      state.ports.set(id, 8231)
      return { ok: true }
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    const runtime = await ensureComfyRuntime(workflow)
    expect(runtime).toEqual({ origin: 'http://127.0.0.1:8231', installationId: 'build-1' })
    expect(launchMock).toHaveBeenCalledWith('build-1', true)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8231/system_stats',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('rejects a saved workflow whose build was removed', async () => {
    state.builds = [build('build-other', 8188)]
    await expect(ensureComfyRuntime(workflow)).rejects.toThrow('方案绑定的本地 ComfyUI 实例不可用')
  })

  it('reports launch failures and missing builds clearly', async () => {
    state.builds = [build('build-1', null)]
    launchMock.mockResolvedValueOnce({ ok: false, message: '端口冲突' })
    await expect(ensureComfyRuntime(workflow)).rejects.toThrow('端口冲突')

    state.builds = []
    await expect(ensureComfyRuntime({ ...workflow, buildId: undefined })).rejects.toThrow(
      '没有可用的本地 ComfyUI 构建'
    )
  })

  it('falls back to a running build or the most recently launched build', async () => {
    state.builds = [build('build-a', null, 5), build('build-b', null, 20)]
    launchMock.mockImplementation(async (id: string) => {
      state.ports.set(id, id === 'build-b' ? 8211 : 8200)
      return { ok: true }
    })
    const launched = await ensureComfyRuntime(null)
    expect(launched).toEqual({ origin: 'http://127.0.0.1:8211', installationId: 'build-b' })
    expect(launchMock).toHaveBeenCalledWith('build-b', true)

    state.ports.clear()
    launchMock.mockClear()
    state.builds = [build('build-a', 8202, 5), build('build-b', null, 20)]
    const running = await ensureComfyRuntime(null)
    expect(running).toEqual({ origin: 'http://127.0.0.1:8202', installationId: 'build-a' })
    expect(launchMock).not.toHaveBeenCalled()
  })
})
