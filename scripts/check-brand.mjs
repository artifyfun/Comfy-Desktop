// Artify 品牌静态巡检（fork 自有）
//
// 判定规则很简单：源码里出现 "Comfy Desktop" 的文件必须在下方 ALLOW 名单里，
// 且每条都写清理由。不在名单里的文件一旦出现该串（例如上游下次合并新增了
// 用户可见文案），巡检直接失败，避免品牌缺口静默扩大。
//
// 运行：pnpm run brand:check
//
// 注意：名单里的「已在出口包装」类文件，字面量保留上游原文是刻意的 ——
// 出口处 brandText / brandMessages 在运行态替换，测试态直通（上游断言不受影响）。
// 渲染结果由 pnpm run brand:probe 单独断言。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEARCH = 'Comfy Desktop'
const EXTENSIONS = new Set(['.ts', '.tsx', '.vue', '.mjs', '.html'])
const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', '.git', 'coverage'])

/** 允许出现 "Comfy Desktop" 的文件 → 理由 */
const ALLOW = new Map([
  // 规则定义本身
  ['packages/host-contract/src/shared/brandMessages.ts', '品牌替换规则定义'],
  // 磁盘 / 系统层标识，改会导致既有安装与 OEM 目录错位
  ['src/main/lib/oem.ts', 'OEM 目录名（磁盘）'],
  ['src/main/lib/uninstallCleanup.ts', '历史 AppData 目录名（磁盘）+ 日志标题'],
  // 开发者日志，用户不可见
  ['src/main/lib/telemetry.ts', 'console.warn 开发者日志'],
  ['src/main/index.ts', 'console.warn 诊断（对话框已包装）'],
  // 已在出口包装（字面量保留上游原文）
  ['src/main/auth/firebaseBridge/bridgeHtml.ts', '登录页 HTML：shell() 与 popup 出口包装'],
  ['src/main/cloud/loopback.ts', '回环页 HTML：html() 出口包装'],
  ['src/main/apps/draftLinks.ts', 'draft 拒绝文案：brandMessages 包装整表'],
  ['src/main/cloud/session.ts', 'SignInFailure 消息：brandText 包装'],
  ['src/main/lib/ipc/sessionActions/delete.ts', '删除安全提示：brandText 包装'],
  ['src/main/lib/snapshots/exportImport.ts', '快照导入错误：brandText 包装'],
  ['src/main/lib/models.ts', '生成 YAML 注释头：brandText 包装'],
  ['src/main/popups/titlePopup.ts', '菜单兜底 label：brandText 包装'],
  // 渲染层 HTML 骨架标题：无边框窗口不显示 OS 标题栏
  ['src/renderer/comfySystemModal.html', 'WebContentsView 骨架标题（不显示）'],
  ['src/renderer/comfyTitleBar.html', 'WebContentsView 骨架标题（不显示）'],
  ['src/renderer/comfyTitlePopup.html', 'WebContentsView 骨架标题（不显示）'],
  ['src/renderer/comfyTitleTooltip.html', 'WebContentsView 骨架标题（不显示）'],
  ['src/renderer/panel.html', 'WebContentsView 骨架标题（不显示）'],
  ['src/renderer/preview.html', '开发预览页（非产品）'],
  ['src/renderer/src/preview/main.ts', '开发预览页（非产品）']
])

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (EXTENSIONS.has(path.extname(entry.name))) out.push(full)
  }
}

const files = []
for (const root of ['src', 'packages']) walk(path.join(repoRoot, root), files)

const hits = []
const violations = []
for (const file of files) {
  const rel = path.relative(repoRoot, file).split(path.sep).join('/')
  if (/\.test\.(ts|tsx|mjs)$/.test(rel)) continue
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  const found = []
  lines.forEach((line, index) => {
    if (line.includes(SEARCH)) found.push({ line: index + 1, text: line.trim() })
  })
  if (found.length === 0) continue
  hits.push({ rel, count: found.length, allowed: ALLOW.has(rel) })
  if (!ALLOW.has(rel)) violations.push({ rel, found })
}

console.log(`巡检范围：${files.length} 个文件｜命中 ${hits.length} 个文件\n`)
for (const hit of hits.sort((a, b) => a.rel.localeCompare(b.rel))) {
  console.log(`${hit.allowed ? 'ok  ' : 'NEW '} ${String(hit.count).padStart(3)}  ${hit.rel}`)
}

if (violations.length > 0) {
  console.error(
    '\n未登记的品牌来源（字面量需在出口处 brandText / brandMessages 包装，或加入 ALLOW 并写理由）：'
  )
  for (const v of violations) {
    for (const f of v.found) console.error(`  ${v.rel}:${f.line}  ${f.text}`)
  }
  process.exit(1)
}

console.log('\n全部命中都在登记名单内')
