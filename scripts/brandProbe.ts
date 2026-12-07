// Artify 品牌出口探针（fork 自有）
//
// 目的：主进程里有一批没走 locales 的字面量文案（登录页 HTML、环回页、
// 对话框、错误消息）。它们在出口处被 brandText / brandMessages 包了一层，
// 源字面量仍是上游原文，所以「grep 打包产物里有没有 Comfy Desktop」不再
// 能说明问题 —— 字面量本来就会留在 bundle 里。
//
// 这个探针改为断言**渲染出来的产物**：实际调用渲染函数，检查输出里既没有
// "Comfy Desktop"，也确实出现了 "Artify"。这样上游下次新增用户可见文案时，
// 探针会直接红，不会静默漏掉。
//
// 运行：pnpm run brand:probe（内部先 esbuild 打包再跑 node；
// 不带 VITEST / NODE_ENV=test，正好走运行态分支）

import {
  renderDoneHtml,
  renderErrorHtml,
  renderPopupBridgeHtml
} from '../src/main/auth/firebaseBridge/bridgeHtml'
import { startLoopbackListener } from '../src/main/cloud/loopback'
import { brandText } from '../packages/host-contract/src/shared/brandMessages'

interface ProbeResult {
  name: string
  ok: boolean
  detail: string
}

const results: ProbeResult[] = []

function expectBranded(name: string, output: string, mustContain: string): void {
  const residue = output.includes('Comfy Desktop')
  const branded = output.includes(mustContain)
  results.push({
    name,
    ok: !residue && branded,
    detail: `残留 "Comfy Desktop": ${residue ? '有' : '无'} | 含 "${mustContain}": ${branded}`
  })
}

async function main(): Promise<void> {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    console.error('探针必须在运行态跑：请勿设置 VITEST 或 NODE_ENV=test')
    process.exit(2)
  }

  expectBranded('brandText(single)', brandText('Quit Comfy Desktop'), 'Quit Artify')
  expectBranded('renderDoneHtml', renderDoneHtml(), 'Returning to Artify')
  expectBranded(
    'renderErrorHtml',
    renderErrorHtml('boom'),
    'Return to Artify and click Sign in again'
  )
  expectBranded(
    'renderPopupBridgeHtml',
    renderPopupBridgeHtml({} as never, 'google' as never),
    'Sign in to Artify'
  )

  const listener = await startLoopbackListener({ expectedState: 'probe', timeoutMs: 50 })
  try {
    const response = await fetch(listener.redirectUri)
    expectBranded('loopback page', await response.text(), 'Return to Artify')
  } finally {
    listener.close()
  }

  let failed = 0
  for (const r of results) {
    if (!r.ok) failed += 1
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`)
  }
  console.log(`\n${results.length - failed}/${results.length} 通过`)
  process.exit(failed === 0 ? 0 : 1)
}

void main()
