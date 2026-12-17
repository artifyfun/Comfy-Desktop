import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getBatchServerOrigin, startBatchServer } from './server'
import * as settings from '../settings'
import { tryOpenExternalUrl } from '../lib/openExternal'

let batchWindow: BrowserWindow | null = null
let ipcRegistered = false

function registerBatchIpc(): void {
  if (ipcRegistered) return
  ipcRegistered = true
  ipcMain.handle('batch:get-config', () => ({ server_origin: getBatchServerOrigin() }))
  ipcMain.handle('batch:select-directory', async () => {
    const parent = batchWindow && !batchWindow.isDestroyed() ? batchWindow : undefined
    const result = parent
      ? await dialog.showOpenDialog(parent, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled) return undefined
    return result.filePaths[0]
  })
  ipcMain.handle('batch:scan-folder', async (_event, folderPath: string) => {
    const resolved = path.resolve(String(folderPath))
    const stats = await fs.promises.stat(resolved)
    if (!stats.isDirectory()) throw new Error('Path is not a directory')
    const items = await fs.promises.readdir(resolved)
    const files: Array<{
      fullPath: string
      fileName: string
      extension: string
      size: number
      isDirectory: boolean
      lastModified: Date
      relativePath: string
    }> = []
    for (const item of items) {
      const fullPath = path.join(resolved, item)
      try {
        const itemStats = await fs.promises.stat(fullPath)
        files.push({
          fullPath,
          fileName: item,
          extension: path.extname(item),
          size: itemStats.size,
          isDirectory: itemStats.isDirectory(),
          lastModified: itemStats.mtime,
          relativePath: item
        })
      } catch {
        continue
      }
    }
    return files
  })
  ipcMain.handle('batch:open-output-folder', async () => {
    try {
      const outputPath = settings.get('outputDir') as string | undefined
      if (!outputPath) return { success: false, error: 'Output directory not configured' }
      if (!fs.existsSync(outputPath)) fs.mkdirSync(outputPath, { recursive: true })
      await shell.openPath(outputPath)
      return { success: true, path: outputPath }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })
}

export async function openBatchWorkbench(): Promise<BrowserWindow> {
  registerBatchIpc()
  if (batchWindow && !batchWindow.isDestroyed()) {
    if (batchWindow.isMinimized()) batchWindow.restore()
    batchWindow.show()
    batchWindow.focus()
    return batchWindow
  }
  const { origin } = await startBatchServer()
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'Artify 批量工作台',
    backgroundColor: '#141414',
    webPreferences: {
      preload: path.join(__dirname, '../preload/batchPreload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  })
  batchWindow = win
  win.on('closed', () => {
    if (batchWindow === win) batchWindow = null
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void tryOpenExternalUrl(url)
    return { action: 'deny' }
  })
  await win.loadURL(`${origin}/batch`)
  return win
}

export function getBatchWindow(): BrowserWindow | null {
  return batchWindow && !batchWindow.isDestroyed() ? batchWindow : null
}
