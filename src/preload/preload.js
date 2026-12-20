'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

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
    dropPaths: (paths) => ipcRenderer.invoke('library:drop-paths', paths),
    onProgress: (cb) => {
      ipcRenderer.on('library:progress', (_e, p) => cb(p));
    },
  },
  score: {
    load: (file) => ipcRenderer.invoke('score:load', file),
    setInstrument: (inst) => ipcRenderer.invoke('score:set-instrument', inst),
    saveAs: (payload) => ipcRenderer.invoke('score:save-as', payload),
    saveTo: (payload) => ipcRenderer.invoke('score:save-to', payload),
    exportMidi: (payload) => ipcRenderer.invoke('score:export-midi', payload),
    importMidi: (file) => ipcRenderer.invoke('score:import-midi', file),
  },
  media: {
    pick: () => ipcRenderer.invoke('media:pick'),
    read: (file) => ipcRenderer.invoke('media:read', file),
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
    opacity: (v) => ipcRenderer.invoke('window:opacity', v),
    passthrough: (on) => ipcRenderer.invoke('window:passthrough', on),
    compactReset: () => ipcRenderer.invoke('window:compact-reset'),
    compactExpand: (on) => ipcRenderer.invoke('window:compact-expand', on),
    onState: (cb) => {
      ipcRenderer.on('window:state', (_e, s) => cb(s));
    },
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    chooseBg: () => ipcRenderer.invoke('app:choose-bg'),
    confirm: (payload) => ipcRenderer.invoke('app:confirm', payload),
    openUrl: (url) => ipcRenderer.invoke('app:open-url', url),
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch (_) {
        return (file && file.path) || '';
      }
    },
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