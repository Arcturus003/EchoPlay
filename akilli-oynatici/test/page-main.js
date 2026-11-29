// Electron main script for tests: one window of a given content size showing a URL.
// Usage: electron test/page-main.js --page-url=<url> --page-size=<w>x<h>
// (switches, not plain arguments: Electron exits at once when given a bare URL argument)
const { app, BrowserWindow } = require('electron');
const url = app.commandLine.getSwitchValue('page-url');
const [width, height] = (app.commandLine.getSwitchValue('page-size') || '1280x720').split('x').map(Number);
app.whenReady().then(() => {
    const win = new BrowserWindow({ width, height, useContentSize: true });
    win.setMenuBarVisibility(false);
    win.loadURL(url);
});
