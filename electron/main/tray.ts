import { Menu, Tray, nativeImage, type BrowserWindow, type NativeImage } from 'electron'
import type { AppSettings } from '../store'

export type TrayHandlers = {
  getPetWindow: () => BrowserWindow | null
  getSettings: () => AppSettings
  /** 已投递条数，仅展示 */
  getApplicationCount: () => number
  setAlwaysOnTop: (value: boolean) => void
  setOpacity: (value: number) => void
  togglePassthrough: () => void
  toggleDock: () => void
  revealPet: () => void
  openChat: () => void
  openSettings: () => void
  quit: () => void
}

let tray: Tray | null = null

/** 按当前设置与窗口状态构建托盘右键菜单。 */
function buildContextMenu(handlers: TrayHandlers): Menu {
  const settings = handlers.getSettings()
  const win = handlers.getPetWindow()
  const visible = Boolean(win && !win.isDestroyed() && win.isVisible())
  const appliedCount = handlers.getApplicationCount()

  return Menu.buildFromTemplate([
    {
      label: '找回桌宠',
      click: () => handlers.revealPet()
    },
    {
      label: visible ? '隐藏桌宠' : '显示桌宠',
      click: () => {
        const pet = handlers.getPetWindow()
        if (!pet || pet.isDestroyed()) return
        if (pet.isVisible()) pet.hide()
        else handlers.revealPet()
        rebuildTrayMenu(handlers)
      }
    },
    { type: 'separator' },
    {
      label: '对话',
      click: () => handlers.openChat()
    },
    {
      label: '设置',
      click: () => handlers.openSettings()
    },
    {
      label: `已投递：${appliedCount}`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: '始终置顶',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => {
        handlers.setAlwaysOnTop(item.checked)
        rebuildTrayMenu(handlers)
      }
    },
    {
      label: '透明度',
      submenu: [1, 0.8, 0.6, 0.4].map((value) => ({
        label: `${Math.round(value * 100)}%`,
        type: 'radio' as const,
        checked: Math.abs(settings.opacity - value) < 0.01,
        click: () => {
          handlers.setOpacity(value)
          rebuildTrayMenu(handlers)
        }
      }))
    },
    {
      label: '贴边收纳 / 展开',
      click: () => handlers.toggleDock()
    },
    {
      label: '切换鼠标穿透',
      click: () => handlers.togglePassthrough()
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => handlers.quit()
    }
  ])
}

/** 刷新托盘菜单勾选态与文案。 */
export function rebuildTrayMenu(handlers: TrayHandlers): void {
  if (!tray) return
  tray.setContextMenu(buildContextMenu(handlers))
}

/** 创建或复用系统托盘图标并绑定菜单。 */
export function createAppTray(iconImage: NativeImage, handlers: TrayHandlers): Tray {
  if (tray) {
    rebuildTrayMenu(handlers)
    return tray
  }

  const image = iconImage.isEmpty()
    ? nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHklEQVQ4T2NkYGD4z0ABYBzVMKoBVAOoGhgZGAAAZhQBAT5Z8ZkAAAAASUVORK5CYII='
      )
    : iconImage

  tray = new Tray(image.resize({ width: 16, height: 16 }))
  tray.setToolTip('求职陪伴桌宠')
  rebuildTrayMenu(handlers)

  tray.on('click', () => {
    handlers.revealPet()
  })

  return tray
}

/** 销毁托盘实例，释放系统资源。 */
export function destroyAppTray(): void {
  tray?.destroy()
  tray = null
}
