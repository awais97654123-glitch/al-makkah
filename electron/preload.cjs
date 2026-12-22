const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('alMakkahDesktop', {
  isElectron: true,
  platform: process.platform,
});
