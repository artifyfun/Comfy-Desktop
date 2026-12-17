import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electronAPI', {
  ArtifyLab: {
    getConfig: () => ipcRenderer.invoke('batch:get-config'),
    selectFile: () => ipcRenderer.invoke('batch:select-directory'),
    scanFolder: (folderPath: string) => ipcRenderer.invoke('batch:scan-folder', folderPath),
    openOutputFolder: () => ipcRenderer.invoke('batch:open-output-folder')
  }
})
