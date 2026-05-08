const { spawn } = require('child_process');
const appConfig = require('../config/app-config.json');

const electronBinary = require('electron');
const clientPort = Number(process.env.CLIENT_PORT || appConfig.clientPort || 3007);

const child = spawn(electronBinary, ['.'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RENDERER_URL: process.env.ELECTRON_RENDERER_URL || `http://127.0.0.1:${clientPort}`,
  },
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
