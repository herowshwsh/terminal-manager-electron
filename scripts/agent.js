#!/usr/bin/env node
/**
 * 本地 Agent - 连接到远程 terminal-manager 服务器
 * 在本机创建终端，通过 WebSocket 中转给远程浏览器
 *
 * 使用方式：
 *   node scripts/agent.js --server ws://your-server:9006
 *   node scripts/agent.js --server wss://your-domain.com
 */

const WebSocket = require('ws');
const pty = require('node-pty');
const os = require('os');

// 解析参数
const args = process.argv.slice(2);
let serverUrl = 'ws://localhost:9006';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--server' && args[i + 1]) {
    serverUrl = args[i + 1];
  }
  if (args[i] === '--help' || args[i] === '-h') {
    console.log(`
终端管理器 - 本地 Agent

用法：
  node agent.js --server <服务器地址>

示例：
  node agent.js --server ws://192.168.1.100:9006
  node agent.js --server wss://terminal.example.com

参数：
  --server <url>  服务器 WebSocket 地址（默认 ws://localhost:9006）
  --help, -h      显示帮助
`);
    process.exit(0);
  }
}

// 确保地址以 /agent 结尾
const agentUrl = serverUrl.replace(/\/+$/, '') + '/agent';

const terminals = new Map();
let ws = null;
let reconnectTimer = null;
let intentionalClose = false;

function getShell() {
  if (process.platform === 'win32') return 'powershell.exe';
  return process.env.SHELL || '/bin/bash';
}

function connect() {
  console.log(`[Agent] 正在连接服务器: ${agentUrl}`);

  ws = new WebSocket(agentUrl);

  ws.on('open', () => {
    console.log('[Agent] ✓ 已连接到服务器');
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  });

  ws.on('message', (msg) => {
    let data;
    try {
      data = JSON.parse(msg.toString());
    } catch (e) {
      return;
    }

    switch (data.type) {
      case 'create': {
        const termId = data.id;
        const shell = getShell();
        const cols = data.cols || 80;
        const rows = data.rows || 24;

        console.log(`[Agent] 创建终端: ${termId} (${shell}, ${cols}x${rows})`);

        try {
          const term = pty.spawn(shell, [], {
            name: 'xterm-256color',
            cols,
            rows,
            cwd: data.cwd || os.homedir(),
            env: {
              ...process.env,
              TERM: 'xterm-256color',
              LANG: 'en_US.UTF-8',
              LC_ALL: 'en_US.UTF-8',
              LC_CTYPE: 'en_US.UTF-8',
            },
            encoding: null,
          });

          const { StringDecoder } = require('string_decoder');
          const utf8Decoder = new StringDecoder('utf8');
          terminals.set(termId, term);

          term.onData((output) => {
            if (ws.readyState === WebSocket.OPEN) {
              const text = Buffer.isBuffer(output) ? utf8Decoder.write(output) : output;
              ws.send(JSON.stringify({ type: 'output', id: termId, data: text }));
            }
          });

          term.onExit(({ exitCode }) => {
            console.log(`[Agent] 终端退出: ${termId} (code: ${exitCode})`);
            terminals.delete(termId);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'exit', id: termId, exitCode }));
            }
          });

          // 回复创建成功
          ws.send(JSON.stringify({ type: 'created', id: termId }));

          // 模拟一个空写入触发 shell prompt
          setTimeout(() => {
            if (terminals.has(termId)) {
              term.resize(cols, rows);
              term.write('');
            }
          }, 30);
        } catch (err) {
          console.error(`[Agent] 创建终端失败: ${err.message}`);
          ws.send(JSON.stringify({ type: 'error', id: termId, data: `创建终端失败: ${err.message}` }));
        }
        break;
      }

      case 'input': {
        const term = terminals.get(data.id);
        if (term) {
          term.write(data.data);
        }
        break;
      }

      case 'resize': {
        const term = terminals.get(data.id);
        if (term && data.cols && data.rows) {
          term.resize(data.cols, data.rows);
        }
        break;
      }

      case 'kill': {
        const term = terminals.get(data.id);
        if (term) {
          term.kill();
          terminals.delete(data.id);
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    if (intentionalClose) return;
    console.log('[Agent] 连接已断开，5 秒后重连...');
    scheduleReconnect();
  });

  ws.on('error', (err) => {
    if (err.code === 'ECONNREFUSED') {
      // 静默处理，等待重连
    } else {
      console.error(`[Agent] 连接错误: ${err.message}`);
    }
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 5000);
}

// 优雅退出
process.on('SIGINT', () => {
  console.log('\n[Agent] 正在断开...');
  intentionalClose = true;
  // 关闭所有终端
  for (const [id, term] of terminals) {
    term.kill();
  }
  terminals.clear();
  if (ws) ws.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  intentionalClose = true;
  for (const [, term] of terminals) term.kill();
  terminals.clear();
  if (ws) ws.close();
  process.exit(0);
});

console.log('终端管理器 - 本地 Agent');
console.log('========================');
connect();
