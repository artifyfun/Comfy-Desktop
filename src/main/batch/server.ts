import express from 'express'
import path from 'node:path'
import type { Server } from 'node:http'
import { app } from 'electron'
import { createBatchRouter } from './routes'
import { findActiveComfyEntry, extractCurrentWorkflow, openWorkflowInCanvas } from './canvasBridge'
import type { BatchParam } from './workflowStore'
import { freeMemory, interrupt, setComfyOrigin } from './comfy'
import {
  addWorkflow,
  deleteWorkflow,
  getActiveWorkflow,
  getWorkflow,
  listWorkflows,
  setActiveWorkflow,
  updateWorkflow
} from './workflowStore'
import { runningPortOf } from '../apps/localBuild'
import { sendWebhookNotification, scheduleSystemShutdown } from './systemActions'

let server: Server | null = null
let serverOrigin = ''
let serverPort = 0

function uiDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'batch-ui')
    : path.join(app.getAppPath(), 'src', 'main', 'batch', 'public')
}

function activeComfyOrigin(): string | null {
  const entry = findActiveComfyEntry()
  if (!entry?.installationId) return null
  const port = runningPortOf(entry.installationId)
  return port ? `http://127.0.0.1:${port}` : null
}

export function getBatchServerOrigin(): string {
  return serverOrigin
}

export function getBatchServerPort(): number {
  return serverPort
}

export function createBatchApp(): express.Express {
  const batchApp = express()
  batchApp.use(express.json({ limit: '100mb' }))

  const ok = (res: express.Response, data: unknown = null, message?: string) =>
    res.json({ success: true, data, ...(message ? { message } : {}) })
  const fail = (res: express.Response, status: number, error: unknown) =>
    res
      .status(status)
      .json({ success: false, message: error instanceof Error ? error.message : String(error) })
  const route =
    (handler: (req: express.Request, res: express.Response) => unknown | Promise<unknown>) =>
    (req: express.Request, res: express.Response) => {
      void Promise.resolve(handler(req, res)).catch((error: unknown) => fail(res, 500, error))
    }

  batchApp.use((req, _res, next) => {
    if (req.method === 'POST' && req.path === '/api/batch/start') {
      const origin = activeComfyOrigin()
      if (origin) {
        setComfyOrigin(origin)
        ;(req.body as { comfyOrigin?: string }).comfyOrigin = origin
      }
    }
    next()
  })
  batchApp.use(createBatchRouter())

  batchApp.post('/api/config', (_req, res) => {
    const origin = activeComfyOrigin()
    setComfyOrigin(origin)
    const active = getActiveWorkflow()
    ok(res, {
      comfyHost: origin,
      serverHost: serverOrigin || `http://127.0.0.1:${serverPort}`,
      lang: 'zh',
      theme: 'dark',
      activeAppId: active?.id ?? '',
      workflows: listWorkflows()
    })
  })

  batchApp.post(
    '/api/config/update',
    route((req, res) => {
      const body = req.body as { activeAppId?: string }
      if (typeof body.activeAppId === 'string') setActiveWorkflow(body.activeAppId)
      ok(res, null, 'Config saved successfully')
    })
  )

  batchApp.get(
    '/api/workflows',
    route((_req, res) => {
      ok(res, listWorkflows())
    })
  )

  batchApp.post(
    '/api/workflows/extract-current',
    route(async (_req, res) => {
      const extracted = await extractCurrentWorkflow()
      const workflow = addWorkflow({
        name: extracted.name,
        buildId: extracted.buildId,
        workflowGraph: extracted.workflowGraph,
        apiPrompt: extracted.apiPrompt
      })
      ok(res, workflow)
    })
  )

  batchApp.post(
    '/api/workflows/:id/select',
    route((req, res) => {
      const workflow = setActiveWorkflow(String(req.params.id))
      if (!workflow) return fail(res, 404, '工作流不存在')
      ok(res, workflow)
    })
  )

  batchApp.post(
    '/api/workflows/:id/update',
    route((req, res) => {
      const body = req.body as { name?: unknown; params?: unknown; buildId?: unknown }
      const params = Array.isArray(body.params)
        ? (body.params as BatchParam[]).filter(
            (p) =>
              p && typeof p === 'object' && typeof p.id === 'string' && typeof p.key === 'string'
          )
        : undefined
      const workflow = updateWorkflow(String(req.params.id), {
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
        ...(typeof body.buildId === 'string' ? { buildId: body.buildId } : {}),
        ...(params ? { params } : {})
      })
      if (!workflow) return fail(res, 404, '工作流不存在')
      ok(res, workflow)
    })
  )

  batchApp.post(
    '/api/workflows/:id/open',
    route(async (req, res) => {
      const workflow = getWorkflow(String(req.params.id))
      if (!workflow) return fail(res, 404, '工作流不存在')
      const origin = activeComfyOrigin()
      if (origin) setComfyOrigin(origin)
      const result = await openWorkflowInCanvas(workflow)
      if (!result.opened) return fail(res, 400, result.error)
      ok(res, result)
    })
  )

  batchApp.post(
    '/api/workflows/:id/delete',
    route((req, res) => {
      ok(res, deleteWorkflow(String(req.params.id)))
    })
  )

  batchApp.post(
    '/api/notify',
    route(async (req, res) => {
      const body = req.body as { url?: string; title?: string; body?: string }
      const result = await sendWebhookNotification({
        url: String(body.url ?? ''),
        title: String(body.title ?? ''),
        body: String(body.body ?? '')
      })
      ok(res, result)
    })
  )

  batchApp.post(
    '/api/shutdown',
    route((req, res) => {
      const body = req.body as { delay?: number; force?: boolean }
      ok(
        res,
        scheduleSystemShutdown({ delay: Number(body.delay ?? 0), force: Boolean(body.force) })
      )
    })
  )

  batchApp.post(
    '/api/comfy/interrupt',
    route(async (_req, res) => {
      const origin = activeComfyOrigin()
      if (!origin) return fail(res, 400, '当前没有运行中的本地 ComfyUI 实例')
      setComfyOrigin(origin)
      await interrupt()
      ok(res, true)
    })
  )

  batchApp.post(
    '/api/comfy/free',
    route(async (_req, res) => {
      const origin = activeComfyOrigin()
      if (!origin) return fail(res, 400, '当前没有运行中的本地 ComfyUI 实例')
      setComfyOrigin(origin)
      await freeMemory()
      ok(res, true)
    })
  )

  const staticDir = uiDir()
  batchApp.use(express.static(staticDir))
  batchApp.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.sendFile(path.join(staticDir, 'index.html'))
  })
  batchApp.use((_req, res) => {
    res.status(404).json({ success: false, message: 'Not found' })
  })

  return batchApp
}

export function startBatchServer(): Promise<{ origin: string; port: number }> {
  if (server && server.listening) {
    return Promise.resolve({ origin: serverOrigin, port: serverPort })
  }
  return new Promise((resolve, reject) => {
    const listener = createBatchApp().listen(0, '127.0.0.1', () => {
      const address = listener.address()
      if (!address || typeof address === 'string') {
        reject(new Error('batch server got invalid address'))
        return
      }
      server = listener
      serverPort = address.port
      serverOrigin = `http://127.0.0.1:${address.port}`
      resolve({ origin: serverOrigin, port: serverPort })
    })
    listener.on('error', (error) => {
      server = null
      serverOrigin = ''
      serverPort = 0
      reject(error)
    })
  })
}

export function stopBatchServer(): Promise<void> {
  if (!server) return Promise.resolve()
  const current = server
  server = null
  serverOrigin = ''
  serverPort = 0
  return new Promise((resolve) => {
    current.close(() => resolve())
  })
}
