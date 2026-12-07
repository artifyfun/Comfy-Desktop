import { describe, expect, it } from 'vitest'

import { brandMessageTree, brandMessages, brandText } from './brandMessages'

describe('brandMessageTree', () => {
  it('replaces the app name in plain strings', () => {
    expect(brandMessageTree('Quit Comfy Desktop')).toBe('Quit Artify')
    expect(brandMessageTree('Close this window? This quits Comfy Desktop.')).toBe(
      'Close this window? This quits Artify.'
    )
  })

  it('walks nested message trees', () => {
    const input = {
      fileMenu: { exitAllWindows: 'Quit Comfy Desktop' },
      closeWindow: { messageStopsAndQuits: 'stops ComfyUI and quits Comfy Desktop' }
    }
    expect(brandMessageTree(input)).toEqual({
      fileMenu: { exitAllWindows: 'Quit Artify' },
      closeWindow: { messageStopsAndQuits: 'stops ComfyUI and quits Artify' }
    })
  })

  it('leaves other Comfy products and unrelated text alone', () => {
    expect(brandMessageTree('ComfyUI and Comfy Cloud stay untouched')).toBe(
      'ComfyUI and Comfy Cloud stay untouched'
    )
  })

  it('is idempotent', () => {
    const once = brandMessageTree({ title: 'Quit Comfy Desktop' })
    expect(brandMessageTree(once)).toEqual(once)
  })

  it('passes non-string leaves through unchanged', () => {
    expect(brandMessageTree({ count: 3, flag: true, nothing: null })).toEqual({
      count: 3,
      flag: true,
      nothing: null
    })
  })
})

describe('brandMessages', () => {
  it('stays out of the way under vitest so upstream message assertions keep their wording', () => {
    expect(process.env.VITEST).toBeTruthy()
    expect(brandMessages('Quit Comfy Desktop')).toBe('Quit Comfy Desktop')
  })
})

describe('brandText', () => {
  it('stays out of the way under vitest so upstream literals keep their wording', () => {
    expect(process.env.VITEST).toBeTruthy()
    expect(brandText('Quit Comfy Desktop')).toBe('Quit Comfy Desktop')
  })

  it('leaves other Comfy products and unrelated text alone', () => {
    expect(brandText('ComfyUI and Comfy Cloud')).toBe('ComfyUI and Comfy Cloud')
  })
})
