'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sky', {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
  library: {
    scan: (dir) => ipcRenderer.invoke('library:scan', dir),
    meta: (file) => ipcRenderer.invoke('library:meta', file),
    choose: () => ipcRenderer.invoke('library:choose'),
    openFile: () => ipcRenderer.invoke('library:open-file'),
  },
  score: {
    load: (file) => ipcRenderer.invoke('score:load', file),
    setInstrument: (inst) => ipcRenderer.invoke('score:set-instrument', inst),
    saveAs: (payload) => ipcRenderer.invoke('score:save-as', payload),
    saveTo: (payload) => ipcRenderer.invoke('score:save-to', payload),
  },
  player: {
    start: (opts) => ipcRenderer.invoke('player:start', opts),
    pause: () => ipcRenderer.invoke('player:pause'),
    resume: () => ipcRenderer.invoke('player:resume'),
    stop: () => ipcRenderer.invoke('player:stop'),
    testKey: (idx) => ipcRenderer.invoke('player:test-key', idx),
    onEvent: (cb) => {
      ipcRenderer.on('player:event', (_e, msg) => cb(msg));
    },
  },
  keymap: {
    probe: (key) => ipcRenderer.invoke('keymap:probe', key),
  },
  hotkeys: {
    suspend: () => ipcRenderer.invoke('hotkeys:suspend'),
    resume: () => ipcRenderer.invoke('hotkeys:resume'),
    probe: (acc) => ipcRenderer.invoke('hotkeys:probe', acc),
  },
  game: {
    status: () => ipcRenderer.invoke('game:status'),
    focus: () => ipcRenderer.invoke('game:focus'),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    compact: (on) => ipcRenderer.invoke('window:compact', on),
    onState: (cb) => {
      ipcRenderer.on('window:state', (_e, s) => cb(s));
    },
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    chooseBg: () => ipcRenderer.invoke('app:choose-bg'),
    confirm: (payload) => ipcRenderer.invoke('app:confirm', payload),
    openUrl: (url) => ipcRenderer.invoke('app:open-url', url),
  },
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    apply: () => ipcRenderer.invoke('update:apply'),
    restart: () => ipcRenderer.invoke('update:restart'),
    onProgress: (cb) => {
      ipcRenderer.on('update:progress', (_e, p) => cb(p));
    },
  },
  notice: {
    check: () => ipcRenderer.invoke('notice:check'),
  },
});
