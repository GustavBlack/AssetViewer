import { Menu, BrowserWindow } from 'electron'
import { openFilesWindow } from './fileOpen'

function createMenu(win: BrowserWindow): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Model...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            // Several files selected together open as one scene.
            const paths = await openFilesWindow(win)
            if (paths.length > 0) {
              win.webContents.send('main:files-open', paths)
            }
          },
        },
        {
          // 0.5.0: append to the current scene instead of replacing it.
          label: 'Add to Scene...',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: async () => {
            const paths = await openFilesWindow(win, { add: true })
            if (paths.length > 0) {
              win.webContents.send('main:files-add', paths)
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Close Model',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            win.webContents.send('main:close-model')
          },
        },
        { type: 'separator' },
        {
          label: 'Export',
          submenu: [
            { label: 'GLB…', click: () => win.webContents.send('main:export', 'glb') },
            { label: 'OBJ…', click: () => win.webContents.send('main:export', 'obj') },
            {
              label: 'FBX — embedded textures…',
              click: () => win.webContents.send('main:export', 'fbx', { embedTextures: true }),
            },
            {
              label: 'FBX — package folder…',
              click: () => win.webContents.send('main:export', 'fbx', { embedTextures: false }),
            },
            { label: 'USD…', click: () => win.webContents.send('main:export', 'usd') },
            { label: 'USDC…', click: () => win.webContents.send('main:export', 'usdc') },
          ],
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Reset Camera',
          accelerator: 'R',
          click: () => {
            win.webContents.send('main:reset-camera')
          },
        },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Keyboard Shortcuts',
          click: () => {
            win.webContents.send('main:show-help')
          },
        },
        { type: 'separator' },
        {
          label: 'About AssetViewer',
          accelerator: 'CmdOrCtrl+I',
          click: () => {
            win.webContents.send('main:show-about')
          },
        },
      ],
    },
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

export { createMenu }
