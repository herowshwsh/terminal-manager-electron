const { spawn } = require('child_process');
const path = require('path');
const appConfig = require('../config/app-config.json');

const serverPort = Number(process.env.SERVER_PORT || appConfig.serverPort || 9006);
const clientPort = Number(process.env.CLIENT_PORT || appConfig.clientPort || 3007);
const clientDir = path.resolve(__dirname, '../client');
const viteBin = path.resolve(clientDir, 'node_modules/vite/bin/vite.js');

const child = spawn(process.execPath, [viteBin, '--port', String(clientPort)], {
  cwd: clientDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_SERVER_PORT: String(serverPort),
    VITE_CLIENT_PORT: String(clientPort),
  },
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
