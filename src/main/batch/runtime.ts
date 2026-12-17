import { comfyWindows, getLastFocusedInstallationId } from '../host/registry'
import { _runningSessions } from '../lib/ipc/shared'
import { launchOnce } from '../apps/localComfy'
import { runningPortOf, usableLocalBuilds } from '../apps/localBuild'
import type { BatchWorkflow } from './workflowStore'

const READY_TIMEOUT_MS = 60_000
const READY_POLL_MS = 500
const READY_REQUEST_TIMEOUT_MS = 2_000

function originForPort(port: number): string {
  return `http://127.0.0.1:${port}`
}

async function waitUntilReady(origin: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${origin}/system_stats`, {
        signal: AbortSignal.timeout(READY_REQUEST_TIMEOUT_MS)
      })
      if (response.ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS))
  }
  throw new Error('本地 ComfyUI 启动超时，请稍后重试')
}

export function currentComfyRuntime(): { origin: string; installationId: string } | null {
  const focused = getLastFocusedInstallationId()
  const entries = [...comfyWindows.values()]
  const ordered = focused
    ? entries.sort(
        (a, b) => Number(b.installationId === focused) - Number(a.installationId === focused)
      )
    : entries
  for (const entry of ordered) {
    if (!entry.installationId || entry.comfyView.webContents.isDestroyed()) continue
    const port = runningPortOf(entry.installationId)
    if (port !== null) {
      return { origin: originForPort(port), installationId: entry.installationId }
    }
  }
  for (const [installationId] of _runningSessions) {
    const port = runningPortOf(installationId)
    if (port !== null) return { origin: originForPort(port), installationId }
  }
  return null
}

export function currentComfyOrigin(): string | null {
  return currentComfyRuntime()?.origin ?? null
}

async function launchAndWait(installationId: string, name: string): Promise<string> {
  const existing = runningPortOf(installationId)
  if (existing !== null) return originForPort(existing)
  const result = await launchOnce(installationId, true)
  const port = runningPortOf(installationId)
  if (!result.ok || port === null) {
    throw new Error(result.message || `无法启动本地 ComfyUI 实例「${name}」`)
  }
  const origin = originForPort(port)
  await waitUntilReady(origin)
  return origin
}

export async function ensureComfyRuntime(
  workflow?: BatchWorkflow | null
): Promise<{ origin: string; installationId: string }> {
  const active = currentComfyRuntime()
  if (active && !workflow?.buildId) return active
  const builds = await usableLocalBuilds()
  if (workflow?.buildId) {
    const port = runningPortOf(workflow.buildId)
    if (port !== null) {
      return { origin: originForPort(port), installationId: workflow.buildId }
    }
    const build = builds.find((item) => item.id === workflow.buildId)
    if (!build) {
      throw new Error('方案绑定的本地 ComfyUI 实例不可用，请选择其他实例或重新提取方案')
    }
    return { origin: await launchAndWait(build.id, build.name), installationId: build.id }
  }
  const running = builds.find((item) => item.port !== null)
  if (running?.port) {
    return { origin: originForPort(running.port), installationId: running.id }
  }
  if (active) return active
  const last = [...builds].sort((a, b) => b.lastLaunchedAt - a.lastLaunchedAt)[0]
  if (!last) throw new Error('没有可用的本地 ComfyUI 构建，请先安装本地 ComfyUI')
  return { origin: await launchAndWait(last.id, last.name), installationId: last.id }
}
