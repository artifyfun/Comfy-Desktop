import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildPickerScript } from './picker'

interface FakeEvent {
  key?: string
  preventDefault: ReturnType<typeof vi.fn>
  stopPropagation: ReturnType<typeof vi.fn>
  stopImmediatePropagation: ReturnType<typeof vi.fn>
}

interface FakeRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

class FakeElement {
  id = ''
  className = ''
  textContent = ''
  type = ''
  style: Record<string, string> = { cssText: '' }
  children: FakeElement[] = []
  parentNode: FakeElement | null = null
  attributes = new Map<string, string>()
  listeners = new Map<string, Array<(event: FakeEvent) => void>>()

  constructor(public tagName: string) {}

  appendChild(child: FakeElement): FakeElement {
    child.parentNode = this
    this.children.push(child)
    return child
  }

  removeChild(child: FakeElement): FakeElement {
    this.children = this.children.filter((item) => item !== child)
    child.parentNode = null
    return child
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  dispatch(type: string, event: FakeEvent): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }

  querySelectorAll(): FakeElement[] {
    return []
  }

  getBoundingClientRect(): FakeRect {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
  }

  getAttributeNames(): string[] {
    return [...this.attributes.keys()]
  }
}

function fakeEvent(key?: string): FakeEvent {
  return {
    key,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    stopImmediatePropagation: vi.fn()
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('buildPickerScript', () => {
  it('tracks Vue node DOM widget rects and intercepts clicks without touching native handlers', async () => {
    const domNode = new FakeElement('DIV')
    domNode.setAttribute('data-node-id', '2')
    domNode.setAttribute('data-node-type', 'SaveImage')
    const domWidget = new FakeElement('DIV')
    domWidget.setAttribute('data-widget-name', 'filename_prefix')
    domWidget.setAttribute('data-widget-type', 'text')
    domWidget.getBoundingClientRect = () => ({
      left: 700,
      top: 220,
      right: 980,
      bottom: 254,
      width: 280,
      height: 34
    })
    const nativePointerHandler = vi.fn()
    domWidget.addEventListener('pointerdown', nativePointerHandler)
    domWidget.addEventListener('click', nativePointerHandler)
    domNode.querySelectorAll = (selector?: string) =>
      selector === '[data-testid="node-widget"][data-widget-name]' ? [domWidget] : []
    const imageNode = new FakeElement('DIV')
    imageNode.setAttribute('data-node-id', '1')
    imageNode.setAttribute('data-node-type', 'LoadImage')
    const imageWidget = new FakeElement('DIV')
    imageWidget.setAttribute('data-widget-name', 'image')
    imageWidget.setAttribute('data-widget-type', 'combo')
    imageWidget.getBoundingClientRect = () => ({
      left: 60,
      top: 126,
      right: 363,
      bottom: 158,
      width: 303,
      height: 32
    })
    imageNode.querySelectorAll = (selector?: string) =>
      selector === '[data-testid="node-widget"][data-widget-name]' ? [imageWidget] : []

    const body = new FakeElement('BODY')
    const fakeDocument = {
      body,
      createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
      querySelectorAll: (selector: string) =>
        selector === '[data-node-id]' ? [domNode, imageNode] : []
    }
    const canvasEl = new FakeElement('CANVAS')
    canvasEl.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 1512,
      bottom: 847,
      width: 1512,
      height: 847
    })
    const nativeCanvasClick = vi.fn()
    const canvas = {
      canvas: canvasEl,
      ds: { scale: 1, offset: [0, 0] },
      processWidgetClick: nativeCanvasClick
    }
    const app = {
      canvas,
      graph: {
        _nodes: [
          {
            id: '2',
            type: 'SaveImage',
            title: 'Save Image',
            pos: [460, 80],
            size: [315, 270],
            flags: {},
            widgets: [{ name: 'filename_prefix', type: 'text', y: 26, computedHeight: 24 }]
          },
          {
            id: '1',
            type: 'LoadImage',
            title: 'Load Image',
            pos: [60, 80],
            size: [315, 314],
            flags: {},
            widgets: [{ name: 'image', type: 'combo', y: 46, computedHeight: 24 }]
          }
        ]
      }
    }
    const windowListeners = new Map<string, Array<(event: FakeEvent) => void>>()
    const fakeWindow = {
      app,
      addEventListener(type: string, listener: (event: FakeEvent) => void) {
        windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener])
      },
      removeEventListener(type: string, listener: (event: FakeEvent) => void) {
        windowListeners.set(
          type,
          (windowListeners.get(type) ?? []).filter((item) => item !== listener)
        )
      }
    }
    const frames: Array<() => void> = []
    vi.stubGlobal('window', fakeWindow)
    vi.stubGlobal('document', fakeDocument)
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const script = buildPickerScript(
      [
        { id: '2', key: 'filename_prefix' },
        { id: '1', key: 'image' }
      ],
      []
    )
    const resultPromise = new Function(`return ${script}`)() as Promise<string>
    frames.at(-1)!()

    const overlay = body.children.find((item) => item.id === 'artify-batch-picker-overlay')!
    const toolbar = body.children.find((item) => item.id === 'artify-batch-picker-toolbar')!
    expect(overlay.children).toHaveLength(2)
    const target = overlay.children.find(
      (item) => item.getAttribute('data-artify-picker-widget') === '2.filename_prefix'
    )!
    const imageTarget = overlay.children.find(
      (item) => item.getAttribute('data-artify-picker-widget') === '1.image'
    )!
    expect(target.style.left).toBe('700px')
    expect(target.style.top).toBe('220px')
    expect(target.style.width).toBe('280px')
    expect(target.style.height).toBe('34px')
    expect(target.style.cssText).toContain('pointer-events:auto')
    expect(imageTarget.style.left).toBe('60px')
    expect(imageTarget.style.top).toBe('126px')
    expect(imageTarget.style.width).toBe('303px')
    expect(imageTarget.style.height).toBe('32px')
    expect(toolbar.children[1]!.textContent).toBe('已选 0 项')

    const click = fakeEvent()
    target.dispatch('click', click)
    expect(click.preventDefault).toHaveBeenCalled()
    expect(click.stopImmediatePropagation).toHaveBeenCalled()
    expect(toolbar.children[1]!.textContent).toBe('已选 1 项')
    expect(target.children[0]!.textContent).toBe('1')
    imageTarget.dispatch('click', fakeEvent())
    expect(toolbar.children[1]!.textContent).toBe('已选 2 项')
    expect(imageTarget.children[0]!.textContent).toBe('2')
    target.dispatch('click', fakeEvent())
    expect(toolbar.children[1]!.textContent).toBe('已选 1 项')
    expect(imageTarget.children[0]!.textContent).toBe('1')
    expect(target.children[0]!.textContent).toBe('+')
    expect(nativeCanvasClick).not.toHaveBeenCalled()
    expect(nativePointerHandler).not.toHaveBeenCalled()

    toolbar.children[3]!.dispatch('click', fakeEvent())
    expect(JSON.parse(await resultPromise)).toEqual({
      cancelled: false,
      selected: [{ id: '1', key: 'image' }]
    })
    expect(body.children).toEqual([])
    expect(canvas.processWidgetClick).toBe(nativeCanvasClick)
  })
})
