const { contextBridge, ipcRenderer } = require('electron');

const IN = ['settings', 'display', 'world', 'cursor', 'idle', 'away', 'cmd', 'click'];

contextBridge.exposeInMainWorld('nori', {
  on: (ch, fn) => { if (IN.includes(ch)) ipcRenderer.on(ch, (_e, ...a) => fn(...a)); },
  interactive: (b) => ipcRenderer.send('interactive', !!b),
  notify: (title, body) => ipcRenderer.send('notify', String(title), String(body)),
  status: (s) => ipcRenderer.send('status', s),
  ready: () => ipcRenderer.send('ready'),
  menu: () => ipcRenderer.send('menu'),
  raise: (b) => ipcRenderer.send('raise', !!b),
});
