import { app, Menu } from 'electron'
import type { BaseWindow, MenuItemConstructorOptions } from 'electron'
import { t } from './lib/i18n'

export type AppMenuDevOverrides = {
  toggleEmbeddedDevTools?: (focusedWindow?: BaseWindow | null) => void
}

export type AppMenuHandlers = {
  onCheckForUpdates?: () => void
  onOpenBatchWorkbench?: () => void
}

export function installAppMenu(
  platform: NodeJS.Platform = process.platform,
  devOverrides?: AppMenuDevOverrides,
  handlers?: AppMenuHandlers
): void {
  const routedDevTools =
    typeof devOverrides?.toggleEmbeddedDevTools === 'function'
      ? devOverrides.toggleEmbeddedDevTools
      : undefined

  const onOpenBatchWorkbench =
    typeof handlers?.onOpenBatchWorkbench === 'function' ? handlers.onOpenBatchWorkbench : undefined
  const batchWorkbenchItem: MenuItemConstructorOptions = {
    label: '批量工作台',
    accelerator: 'CmdOrCtrl+Shift+B',
    click: () => {
      onOpenBatchWorkbench?.()
    }
  }

  if (platform !== 'darwin') {
    const viewSubmenu: MenuItemConstructorOptions[] = [
      ...(onOpenBatchWorkbench ? [batchWorkbenchItem, { type: 'separator' as const }] : []),
      { role: 'togglefullscreen' }
    ]
    if (routedDevTools) {
      viewSubmenu.push(
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        {
          label: 'Toggle Developer Tools',
          accelerator: 'Control+Shift+I',
          click: (_menuItem, bw) => {
            routedDevTools(bw)
          }
        }
      )
    }
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ label: t('appMenu.view'), submenu: viewSubmenu }])
    )
    return
  }
  const onCheckForUpdates =
    typeof handlers?.onCheckForUpdates === 'function' ? handlers.onCheckForUpdates : undefined

  const appMenu: MenuItemConstructorOptions = onCheckForUpdates
    ? {
        label: app.name,
        submenu: [
          { role: 'about' },
          {
            label: t('appMenu.checkForUpdates'),
            click: () => {
              onCheckForUpdates()
            }
          },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      }
    : { role: 'appMenu' }

  const template: MenuItemConstructorOptions[] = [
    appMenu,
    { role: 'editMenu' },
    ...(routedDevTools
      ? ([
          {
            label: t('appMenu.view'),
            submenu: [
              { role: 'reload' },
              { role: 'forceReload' },
              {
                label: 'Toggle Developer Tools',
                accelerator: 'Alt+Command+I',
                click: (_menuItem, bw) => {
                  routedDevTools(bw)
                }
              }
            ]
          }
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: t('appMenu.window'),
      submenu: [
        ...(onOpenBatchWorkbench ? [batchWorkbenchItem, { type: 'separator' as const }] : []),
        { role: 'minimize' },
        { role: 'zoom' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'front' }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
