import { exec } from 'node:child_process'
import { platform } from 'node:os'

export interface WebhookNotification {
  url: string
  title: string
  body: string
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  return (
    host === 'localhost' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    (!!ipv4 &&
      (ipv4[1] === '127' ||
        ipv4[1] === '10' ||
        (ipv4[1] === '172' && Number(ipv4[2]) >= 16 && Number(ipv4[2]) <= 31) ||
        (ipv4[1] === '192' && ipv4[2] === '168') ||
        (ipv4[1] === '169' && ipv4[2] === '254') ||
        ipv4[1] === '0'))
  )
}

export async function sendWebhookNotification(
  payload: WebhookNotification
): Promise<{ status: number } | { error: string }> {
  const url = String(payload.url || '').trim()
  const title = String(payload.title || '').slice(0, 200)
  const bodyText = String(payload.body || '').slice(0, 2000)
  if (!/^https:\/\//i.test(url)) return { error: 'url must be a valid https webhook' }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { error: 'invalid url' }
  }
  if (isPrivateHost(parsed.hostname)) return { error: 'private network addresses are not allowed' }
  const noRedirect = { redirect: 'manual' as const }
  let target = url
  let init: RequestInit
  if (parsed.pathname.includes('/sendMessage')) {
    init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `${title}\n${bodyText}`.trim() }),
      ...noRedirect
    }
  } else if (parsed.hostname === 'api.day.app' || parsed.hostname === 'api.bark.app') {
    target = `${parsed.origin}${parsed.pathname}/${encodeURIComponent(title)}/${encodeURIComponent(bodyText || 'done')}`
    init = { method: 'GET', ...noRedirect }
  } else {
    init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body: bodyText }),
      ...noRedirect
    }
  }
  try {
    const resp = await fetch(target, init)
    return { status: resp.status }
  } catch (e) {
    return { error: (e as Error).message }
  }
}

export interface ShutdownOptions {
  delay: number
  force: boolean
}

export function scheduleSystemShutdown(
  opts: ShutdownOptions
): { started: true } | { error: string } {
  const { delay = 0, force = false } = opts
  if (delay < 0 || delay > 3600) return { error: 'Delay must be between 0 and 3600 seconds' }
  const currentPlatform = platform()
  let command: string
  switch (currentPlatform) {
    case 'win32':
      command = `shutdown /s ${force ? '/f' : ''} ${delay > 0 ? `/t ${delay}` : ''}`.trim()
      break
    case 'darwin':
    case 'linux':
      command = delay > 0 ? `sudo shutdown -h +${Math.ceil(delay / 60)}` : 'sudo shutdown -h now'
      break
    default:
      return { error: `Unsupported operating system: ${currentPlatform}` }
  }
  exec(command, () => {})
  return { started: true }
}
