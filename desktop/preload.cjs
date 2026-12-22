const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  setTheme: (theme) => ipcRenderer.send('theme', theme),
});

// macOS keeps its standard title bar, so the page needs no drag regions there.
if (process.platform !== 'darwin') {
  // The root element does not exist yet when this runs.
  new MutationObserver((_records, observer) => {
    if (!document.documentElement) return;
    document.documentElement.dataset.desktop = '';
    observer.disconnect();
  }).observe(document, { childList: true });
}
