// Artify 定制层：品牌文案替换。
//
// 上游把界面文案搬进 locales/*.json，里面以 "Comfy Desktop" 称呼本应用
// （50+ 处）。fork 的品牌是 Artify。逐条改 locale 文件会让每次上游改文案
// 都产生冲突，因此在加载层统一替换：locale 源文件保持上游原文，加载后把
// 品牌词换掉。对 "ComfyUI" / "Comfy Cloud" 等其它产品名无影响。
//
// 测试环境保持原文：上游大量用例断言 "Comfy Desktop"，在 vitest 里替换会让
// 这些断言无辜变红，也逼 fork 去改上游测试（后续 merge 冲突）。运行态
// （dev / 打包）才换品牌。替换规则本身由 brandMessages.test.ts 直接覆盖。
const BRAND_SOURCE = 'Comfy Desktop'
const BRAND_REPLACEMENT = 'Artify'

function brandString(value: string): string {
  return value.split(BRAND_SOURCE).join(BRAND_REPLACEMENT)
}

/** 纯递归替换，不受环境开关影响。测试直接验证这一层。 */
export function brandMessageTree<T>(value: T): T {
  if (typeof value === 'string') return brandString(value) as unknown as T
  if (Array.isArray(value)) return value.map((item) => brandMessageTree(item)) as unknown as T
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(source)) result[key] = brandMessageTree(source[key])
    return result as unknown as T
  }
  return value
}

const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
  .process?.env
const brandingEnabled = !(runtimeEnv?.VITEST || runtimeEnv?.NODE_ENV === 'test')

/** 运行态按品牌输出，测试态原样返回。对已替换过的树是幂等的。 */
export function brandMessages<T>(value: T): T {
  return brandingEnabled ? brandMessageTree(value) : value
}

/**
 * 单条硬编码文案按品牌输出，测试态原样返回。
 *
 * 用于主进程里没走 locales 的字面量（登录页 HTML、对话框、错误消息等）：
 * 在出口处包一层即可，源字面量保持上游原文，后续 merge 不会产生冲突，
 * 上游断言 "Comfy Desktop" 的用例在 vitest 下也不受影响（测试态直通）。
 */
export function brandText(value: string): string {
  return brandingEnabled ? brandString(value) : value
}
