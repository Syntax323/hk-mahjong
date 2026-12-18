// Electron entry point for the Windows / macOS / Linux desktop app.
import { app, BrowserWindow, ipcMain, shell, Menu } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let win;
let hosted = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 820, minHeight: 600,
    backgroundColor: '#0e4a37', title: 'Hong Kong Mahjong',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(here, '../dist/web/index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

ipcMain.handle('host-server', async (_e, port) => {
  if (hosted) return { port: hosted.port, addresses: hosted.addresses };
  const { startServer } = await import('../server/server.js');
  hosted = await startServer({ port: Number(port) || 8787, staticDir: path.join(here, '../dist/web') });
  return { port: hosted.port, addresses: hosted.addresses };
});
ipcMain.handle('stop-server', async () => { if (hosted) { await hosted.close(); hosted = null; } return true; });
ipcMain.handle('app-version', () => app.getVersion());

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', async () => {
  if (hosted) await hosted.close();
  if (process.platform !== 'darwin') app.quit();
});
