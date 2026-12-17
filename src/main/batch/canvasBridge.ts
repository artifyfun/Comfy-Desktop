import { comfyWindows, getLastFocusedInstallationId } from '../host/registry'
import type { ComfyWindowEntry } from '../host/registry'
import { openEmbeddedWorkflow } from '../apps/openInComfy'
import type { BatchWorkflow } from './workflowStore'
import { buildPickerScript } from './picker'
import type { PickerResult } from './picker'

export interface ExtractedWorkflow {
  name: string
  buildId: string
  workflowGraph: Record<string, unknown> | null
  apiPrompt: Record<string, { class_type?: string; inputs?: Record<string, unknown> }>
}

const EXTRACT_SCRIPT = `(function(){
  var app=window.app||(window.comfyAPI&&window.comfyAPI.app&&window.comfyAPI.app.app);
  if(!app||!app.graph||typeof app.graphToPrompt!=='function'){
    return Promise.resolve(JSON.stringify({error:'当前窗口没有可用的 ComfyUI 工作流'}));
  }
  return Promise.resolve(app.graphToPrompt()).then(function(res){
    var output=res&&res.output?res.output:{};
    var workflow=res&&res.workflow?res.workflow:null;
    var name='';
    try{
      var w=app.extensionManager&&app.extensionManager.workflow&&app.extensionManager.workflow.activeWorkflow;
      if(w){
        name=w.name||name;
        var state=w.changeTracker&&w.changeTracker.activeState||w.activeState;
        if(state&&Array.isArray(state.nodes))workflow=state;
      }
    }catch(e){}
    return JSON.stringify({output:output,workflow:workflow,name:name});
  }).catch(function(err){
    return JSON.stringify({error:String(err&&err.message||err)});
  });
})()`

export function findActiveComfyEntry(): ComfyWindowEntry | null {
  const entries = [...comfyWindows.values()].filter(
    (entry) => !!entry.installationId && !entry.comfyView.webContents.isDestroyed()
  )
  const lastId = getLastFocusedInstallationId()
  return entries.find((entry) => entry.installationId === lastId) ?? entries[0] ?? null
}

export async function extractCurrentWorkflow(): Promise<ExtractedWorkflow> {
  const entry = findActiveComfyEntry()
  if (!entry || !entry.installationId) {
    throw new Error('没有正在运行的本地 ComfyUI 实例，请先在 C 界面打开一个工作流')
  }
  const result: unknown = await entry.comfyView.webContents.executeJavaScript(EXTRACT_SCRIPT, true)
  if (typeof result !== 'string') throw new Error('ComfyUI 返回了无效的工作流数据')
  const parsed = JSON.parse(result) as {
    error?: string
    output?: ExtractedWorkflow['apiPrompt']
    workflow?: Record<string, unknown> | null
    name?: string
  }
  if (parsed.error) throw new Error(parsed.error)
  if (!parsed.output || Object.keys(parsed.output).length === 0) {
    throw new Error('当前画布没有可提取的工作流')
  }
  return {
    name: parsed.name || '未命名工作流',
    buildId: entry.installationId,
    workflowGraph:
      parsed.workflow && Array.isArray((parsed.workflow as { nodes?: unknown }).nodes)
        ? parsed.workflow
        : null,
    apiPrompt: parsed.output
  }
}

export async function openWorkflowInCanvas(
  workflow: BatchWorkflow
): Promise<{ opened: true } | { opened: false; error: string }> {
  const entry = findActiveComfyEntry()
  const build = workflow.buildId ?? entry?.installationId
  if (!build) return { opened: false, error: '没有可用的本地 ComfyUI 构建' }
  if (workflow.workflowGraph) {
    return openEmbeddedWorkflow(
      { where: 'local', build },
      { format: 'graph', data: workflow.workflowGraph },
      workflow.name
    )
  }
  return openEmbeddedWorkflow(
    { where: 'local', build },
    { format: 'api', data: workflow.apiPrompt },
    workflow.name
  )
}

export async function pickParametersOnCanvas(workflow: BatchWorkflow): Promise<PickerResult> {
  const entry = findActiveComfyEntry()
  if (!entry || !entry.installationId) {
    throw new Error('没有正在运行的本地 ComfyUI 实例，请先在 C 界面打开一个工作流')
  }
  const candidates = workflow.params.map((param) => ({ id: String(param.id), key: param.key }))
  if (candidates.length === 0) throw new Error('当前工作流没有可批量替换的输入参数')
  const selected = workflow.params
    .filter((param) => param.enabled !== false)
    .slice()
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
    .map((param) => ({ id: String(param.id), key: param.key }))
  const script = buildPickerScript(candidates, selected)
  if (entry.window && !entry.window.isDestroyed()) {
    if (entry.window.isMinimized()) entry.window.restore()
    entry.window.show()
    entry.window.focus()
  }
  if (!entry.comfyView.webContents.isDestroyed()) entry.comfyView.webContents.focus()
  const result: unknown = await entry.comfyView.webContents.executeJavaScript(script, true)
  if (typeof result !== 'string') throw new Error('ComfyUI 返回了无效的参数选择数据')
  const parsed = JSON.parse(result) as PickerResult & { error?: string }
  if (parsed.error) throw new Error(parsed.error)
  return {
    cancelled: Boolean(parsed.cancelled),
    selected: Array.isArray(parsed.selected)
      ? parsed.selected.map((item) => ({ id: String(item.id), key: String(item.key) }))
      : []
  }
}
