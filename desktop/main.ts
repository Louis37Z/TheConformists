import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerSaveBlocker,
  screen,
  session,
  shell,
  Tray,
  type MenuItemConstructorOptions,
  type Rectangle,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppSnapshot } from '../shared/types.js';
import { startServer, type RunningServer } from '../server/app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.PORT || 4310);
const TITLE_BAR_HEIGHT = 52; // h-13, the page's own top bar
/** Same values as --panel and --ink in src/index.css. */
const COLORS = {
  dark: { panel: '#151a18', ink: '#e9eeec' },
  light: { panel: '#ffffff', ink: '#182420' },
};

let win: BrowserWindow | null = null;
let server: RunningServer | null = null;
let tray: Tray | null = null;
let quitting = false;

// --- Window placement -------------------------------------------------------

const windowFile = () => path.join(app.getPath('userData'), 'window.json');

function loadPlacement(): Partial<Rectangle> & { maximized?: boolean } {
  try {
    const saved = JSON.parse(fs.readFileSync(windowFile(), 'utf8'));
    // The monitor it was on may be gone.
    const area = screen.getDisplayMatching(saved).workArea;
    const visible =
      saved.x < area.x + area.width - 80 &&
      saved.x + saved.width > area.x + 80 &&
      saved.y >= area.y - 10 &&
      saved.y < area.y + area.height - 80;
    if (visible) return saved;
    return { width: saved.width, height: saved.height };
  } catch {
    return {};
  }
}

function savePlacement(w: BrowserWindow): void {
  try {
    fs.writeFileSync(
      windowFile(),
      JSON.stringify({ ...w.getNormalBounds(), maximized: w.isMaximized() })
    );
  } catch {
    // only a convenience
  }
}

// --- Window -----------------------------------------------------------------

function openExternal(url: string): void {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

function createWindow(url: string): BrowserWindow {
  const { maximized, ...bounds } = loadPlacement();
  // Otherwise the spell checker downloads dictionaries from Google.
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerLanguages([]);
  const colors = COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
  const w = new BrowserWindow({
    width: 1360,
    height: 860,
    ...bounds,
    minWidth: 560,
    minHeight: 480,
    show: false,
    title: 'TheConformists',
    icon: path.join(ROOT, 'desktop/icon.png'),
    backgroundColor: colors.panel,
    ...(process.platform === 'darwin'
      ? {}
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: {
            color: '#00000000', // the page shows through, dimmed by a dialog too
            symbolColor: colors.ink,
            height: TITLE_BAR_HEIGHT,
          },
        }),
    webPreferences: {
      preload: path.join(ROOT, 'desktop/preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  if (maximized) w.maximize();
  w.once('ready-to-show', () => w.show());

  w.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternal(target);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin === url) return;
    event.preventDefault();
    openExternal(target);
  });
  w.webContents.session.setPermissionRequestHandler((_wc, permission, done) =>
    done(permission === 'clipboard-sanitized-write')
  );

  // There is no menu bar, so its usual shortcuts are handled here.
  w.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const zoom = w.webContents.getZoomLevel();
    if (input.key === 'F12') w.webContents.toggleDevTools();
    else if (!(input.control || input.meta) || input.alt) return;
    else if (input.key === '=' || input.key === '+')
      w.webContents.setZoomLevel(Math.min(zoom + 0.5, 4));
    else if (input.key === '-')
      w.webContents.setZoomLevel(Math.max(zoom - 0.5, -3));
    else if (input.key === '0') w.webContents.setZoomLevel(0);
    else return;
    event.preventDefault();
  });

  w.webContents.on('context-menu', (_event, p) => {
    const items: MenuItemConstructorOptions[] = [];
    if (/^https?:/i.test(p.linkURL)) {
      items.push({ label: '打开链接', click: () => openExternal(p.linkURL) });
    }
    if (p.isEditable) {
      items.push(
        { label: '撤销', role: 'undo', enabled: p.editFlags.canUndo },
        { type: 'separator' },
        { label: '剪切', role: 'cut', enabled: p.editFlags.canCut },
        { label: '复制', role: 'copy', enabled: p.editFlags.canCopy },
        { label: '粘贴', role: 'paste', enabled: p.editFlags.canPaste },
        { type: 'separator' },
        { label: '全选', role: 'selectAll' }
      );
    } else if (p.selectionText.trim()) {
      items.push({ label: '复制', role: 'copy' });
    }
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: w });
  });

  w.on('close', (event) => {
    savePlacement(w);
    if (quitting) return;
    event.preventDefault();
    if (tray && server?.engine.getSnapshot().settings.keepInBackground) hideToTray(w);
    else void quit();
  });
  w.on('closed', () => {
    win = null;
  });
  w.on('focus', () => w.flashFrame(false));

  void w.loadURL(url);
  return w;
}

function focusWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// --- Background -------------------------------------------------------------

const trayHintFile = () => path.join(app.getPath('userData'), 'tray-hint');

function hideToTray(w: BrowserWindow): void {
  w.hide();
  // Said once: a window that vanishes while its program goes on is a surprise.
  if (fs.existsSync(trayHintFile())) return;
  try {
    fs.writeFileSync(trayHintFile(), '');
  } catch {
    // it will be said again
  }
  notify('TheConformists 仍在后台运行', 'AI 会继续工作。点托盘图标或再次启动程序即可打开，右键图标可以退出。', focusWindow);
}

function describe(snapshot: AppSnapshot): string {
  const running = snapshot.projects.filter((p) => p.isRunning).length;
  if (running > 0) return `${running} 个项目正在运行`;
  return snapshot.breakpoints.length > 0 ? '等待额度恢复' : '空闲';
}

function createTray({ engine }: RunningServer): void {
  try {
    const size = process.platform === 'darwin' ? 18 : process.platform === 'win32' ? 16 : 22;
    const image = nativeImage.createFromPath(path.join(ROOT, 'desktop/icon.png'));
    tray = new Tray(image.resize({ width: size, height: size, quality: 'best' }));
  } catch (err) {
    // A desktop without a tray: closing the window then quits as usual.
    console.error('[desktop] no tray', err);
    return;
  }
  let shown = '';
  let blocker: number | undefined;
  const update = (snapshot: AppSnapshot) => {
    // Paused work must wake up on time too.
    const busy =
      snapshot.projects.some((p) => p.isRunning) ||
      (snapshot.settings.autoResume && snapshot.breakpoints.some((b) => b.resumeAt));
    if (busy && blocker === undefined) {
      blocker = powerSaveBlocker.start('prevent-app-suspension');
    } else if (!busy && blocker !== undefined) {
      powerSaveBlocker.stop(blocker);
      blocker = undefined;
    }
    const status = describe(snapshot);
    if (status === shown) return;
    shown = status;
    tray?.setToolTip(`TheConformists · ${status}`);
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: status, enabled: false },
        { type: 'separator' },
        { label: '打开 TheConformists', click: focusWindow },
        { label: '退出', click: () => void quit() },
      ])
    );
  };
  tray.on('click', focusWindow);
  update(engine.getSnapshot());
  engine.on('snapshot', update);
}

/** Quit, asking first if that would cut off agents that are still working. */
async function quit(): Promise<void> {
  if (quitting) return;
  if (win && server?.engine.hasRunningTurns()) {
    focusWindow();
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'TheConformists',
      message: '还有 AI 在工作，要退出吗？',
      detail:
        '退出会中止它们正在进行的任务。对话和已完成的结果会保留。只关闭窗口则会让它们在后台继续（可在设置里更改）。',
      buttons: ['中止并退出', '取消'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return;
  }
  quitting = true;
  win?.hide();
  tray?.destroy();
  tray = null; // the agents being stopped still report
  await server?.close();
  app.exit(0);
}

// --- Notifications ----------------------------------------------------------

function notify(title: string, body: string, onClick: () => void): void {
  if (!Notification.isSupported()) return;
  const note = new Notification({ title, body });
  note.on('click', onClick);
  note.show();
}

function clock(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${time}`;
}

/** Tell someone who is looking elsewhere what has finished or got stuck. */
function watchForNews({ engine }: RunningServer): void {
  let running = new Set<string>();
  let known: Set<string> | null = null;
  engine.on('snapshot', (snapshot: AppSnapshot) => {
    const now = new Set(snapshot.projects.filter((p) => p.isRunning).map((p) => p.id));
    const finished = snapshot.projects.filter((p) => running.has(p.id) && !now.has(p.id));
    running = now;
    // Those found at the start are old news.
    const before = known ?? new Set(snapshot.breakpoints.map((b) => b.id));
    const stuck = snapshot.breakpoints.filter((b) => !before.has(b.id));
    known = new Set(snapshot.breakpoints.map((b) => b.id));
    if (!win || win.isFocused() || quitting) return;

    const open = (projectId: string) => () => {
      focusWindow();
      try {
        engine.selectProject(projectId);
      } catch {
        // deleted since
      }
    };
    // One for each AI, however many of its tasks are waiting.
    for (const b of stuck.filter((x, i) => stuck.findIndex((y) => y.agentId === x.agentId) === i)) {
      win.flashFrame(true);
      const next = !b.resumeAt
        ? '需要充值或换一个模型，点击处理。'
        : snapshot.settings.autoResume
        ? `${clock(b.resumeAt)} 会自动继续，也可以现在换模型接着做。`
        : `${clock(b.resumeAt)} 之后可以继续。`;
      notify(`${b.agentName} 额度用尽`, `${b.projectName}：${next}`, open(b.projectId));
    }
    for (const project of finished) {
      // Already told why it stopped.
      if (snapshot.breakpoints.some((b) => b.projectId === project.id)) continue;
      win.flashFrame(true);
      notify(project.name, 'AI 已停下，点击查看结果。', open(project.id));
    }
  });
}

// --- Start ------------------------------------------------------------------

/**
 * The working directory is the default workspace, and for a double-clicked
 * program that would be its own (possibly temporary) folder.
 */
function chooseWorkingDirectory(): void {
  if (!app.isPackaged) return;
  const dir = path.join(app.getPath('documents'), 'TheConformists');
  const home = process.env.CONFORMISTS_HOME || path.join(os.homedir(), '.theconformists');
  try {
    if (!fs.existsSync(path.join(home, 'projects.json'))) {
      fs.mkdirSync(dir, { recursive: true });
    }
    process.chdir(fs.existsSync(dir) ? dir : os.homedir());
  } catch {
    process.chdir(os.homedir());
  }
}

/** Whether the program holding our port is another copy of this one. */
async function isOurs(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/snapshot`, {
      signal: AbortSignal.timeout(2000),
    });
    const body = (await res.json()) as Partial<AppSnapshot>;
    return Array.isArray(body.projects) && Array.isArray(body.providers);
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  const pickFolder = async (initialDir?: string) => {
    const options = {
      title: '选择工作目录',
      defaultPath: initialDir && fs.existsSync(initialDir) ? initialDir : os.homedir(),
      properties: ['openDirectory' as const, 'createDirectory' as const],
    };
    const { filePaths } = await (win
      ? dialog.showOpenDialog(win, options)
      : dialog.showOpenDialog(options));
    return { path: filePaths[0] ?? null, supported: true };
  };

  try {
    // A fixed port, because the page's saved theme and layout belong to it.
    server = await startServer({ port: PORT, pickFolder });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
    if (await isOurs(PORT)) {
      // Two copies would overwrite each other's projects.
      dialog.showErrorBox(
        'TheConformists 已在运行',
        '浏览器版或另一个副本正在使用同一份数据。请先关闭它（命令行窗口或 Node.js 进程），再打开桌面版。'
      );
      app.exit(1);
      return;
    }
    server = await startServer({ port: 0, pickFolder });
  }
  watchForNews(server);
  win = createWindow(server.url);
  createTray(server);
  win.on('session-end', () => server?.engine.shutdown());
}

ipcMain.on('theme', (event, theme: unknown) => {
  if (!win || event.sender !== win.webContents) return;
  const colors = COLORS[theme === 'light' ? 'light' : 'dark'];
  win.setBackgroundColor(colors.panel);
  if (process.platform !== 'darwin') {
    win.setTitleBarOverlay({ color: '#00000000', symbolColor: colors.ink });
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('com.theconformists.desktop');
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  app.on('second-instance', focusWindow);
  app.on('activate', focusWindow); // macOS: the Dock icon
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    void quit();
  });
  app.on('window-all-closed', () => {}); // quit() decides
  process.on('SIGTERM', () => void quit());
  chooseWorkingDirectory();
  app
    .whenReady()
    .then(start)
    .catch((err: Error) => {
      dialog.showErrorBox('TheConformists 无法启动', err.stack ?? String(err));
      app.exit(1);
    });
}
