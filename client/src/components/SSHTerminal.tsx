import React, { useEffect, useRef, useCallback } from 'react';
import { Terminal as XTerminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { WebLinksAddon } from 'xterm-addon-web-links';

interface SSHTerminalProps {
  id: string;
  wsUrl: string;
  activationKey?: number;
  config: {
    host: string;
    port: number;
    username: string;
    password?: string;
    authType: 'password' | 'key';
    privateKeyPath?: string;
  };
  onReady?: (sendInput: (data: string) => void) => void;
  onExit?: (sessionId: string) => void;
  onError?: (msg: string) => void;
  onConnected?: (sessionId: string) => void;
  bgEnabled?: boolean;
}

const SSHTerminal: React.FC<SSHTerminalProps> = ({ id, wsUrl, activationKey, config, onReady, onExit, onError, onConnected, bgEnabled }) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef(id);
  const exitNotifiedRef = useRef(false);
  const scheduleLayoutSyncRef = useRef<((focus?: boolean) => void) | null>(null);
  const resizeRafRef = useRef<number | null>(null);
  const resizeTimersRef = useRef<number[]>([]);

  const sendInput = useCallback((data: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'input', data }));
    }
  }, []);

  useEffect(() => {
    if (!terminalRef.current) return;
    let disposed = false;
    sessionIdRef.current = id;
    exitNotifiedRef.current = false;

    const xterm = new XTerminal({
      theme: {
        background: bgEnabled ? 'rgba(11, 15, 20, 0.75)' : '#0b0f14',
        foreground: '#dbe4ee',
        cursor: '#2dd4bf',
        cursorAccent: '#0b0f14',
        selectionBackground: 'rgba(45, 212, 191, 0.24)',
        black: '#0b0f14', red: '#f87171', green: '#34d399', yellow: '#fbbf24',
        blue: '#60a5fa', magenta: '#c084fc', cyan: '#2dd4bf', white: '#dbe4ee',
        brightBlack: '#475569', brightRed: '#fca5a5', brightGreen: '#86efac',
        brightYellow: '#fde68a', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe',
        brightCyan: '#99f6e4', brightWhite: '#ffffff',
      },
      fontFamily: "'Monaco', 'Menlo', 'Ubuntu Mono', 'Consolas', 'PingFang SC', 'Microsoft YaHei', monospace",
      fontSize: 14,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 10000,
      allowTransparency: true,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    xterm.loadAddon(fitAddon);
    xterm.loadAddon(webLinksAddon);
    xterm.open(terminalRef.current);

    // Unicode 11 支持：正确处理中文等 CJK 双宽度字符，修复复制乱码
    import('xterm-addon-unicode11').then(({ Unicode11Addon }) => {
      if (!disposed) {
        xterm.loadAddon(new Unicode11Addon());
        xterm.unicode.activeVersion = '11';
      }
    }).catch((err) => console.warn('[SSHTerminal] Unicode11Addon load failed:', err));

    const notifyExit = () => {
      if (exitNotifiedRef.current) return;
      exitNotifiedRef.current = true;
      onExit?.(sessionIdRef.current);
    };

    const syncTerminalLayout = (notifyServer = true, focus = false) => {
      if (disposed || !terminalRef.current) return false;

      const rect = terminalRef.current.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return false;

      fitAddon.fit();

      if (focus) {
        xterm.focus();
      }

      if (notifyServer && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'resize', cols: xterm.cols, rows: xterm.rows }));
      }

      return true;
    };

    const scheduleLayoutSync = (focus = false) => {
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
      }
      resizeTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      resizeTimersRef.current = [];

      resizeRafRef.current = requestAnimationFrame(() => {
        syncTerminalLayout(true, focus);
      });

      [60, 180, 360, 720].forEach((delay) => {
        const timer = window.setTimeout(() => {
          syncTerminalLayout(true, focus);
        }, delay);
        resizeTimersRef.current.push(timer);
      });
    };
    scheduleLayoutSyncRef.current = scheduleLayoutSync;

    scheduleLayoutSync();

    // 显示连接信息
    xterm.write(`\x1b[36m正在连接 ${config.username}@${config.host}:${config.port} ...\x1b[0m\r\n`);

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      syncTerminalLayout(false);
      ws.send(JSON.stringify({
        type: 'connect',
        host: config.host,
        port: config.port,
        username: config.username,
        password: config.password,
        authType: config.authType,
        privateKeyPath: config.privateKeyPath,
        sessionId: id,
        cols: xterm.cols,
        rows: xterm.rows,
      }));
      scheduleLayoutSync();
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'output') {
          xterm.write(data.data);
        } else if (data.type === 'connected') {
          sessionIdRef.current = data.sessionId || id;
          xterm.write(`\r\n\x1b[32m✓ 已连接到 ${config.username}@${config.host}\x1b[0m\r\n`);
          scheduleLayoutSync(true);
          onReady?.(sendInput);
          onConnected?.(sessionIdRef.current);
        } else if (data.type === 'error') {
          xterm.write(`\r\n\x1b[31m✗ ${data.data}\x1b[0m\r\n`);
          onError?.(data.data);
        } else if (data.type === 'exit') {
          xterm.write('\r\n\x1b[33m[SSH 连接已关闭]\x1b[0m\r\n');
          notifyExit();
        }
      } catch (e) {}
    };

    ws.onclose = () => {
      xterm.write('\r\n\x1b[31m[连接已断开]\x1b[0m\r\n');
      notifyExit();
    };
    ws.onerror = () => xterm.write('\r\n\x1b[31m[连接错误]\x1b[0m\r\n');

    xterm.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const handleResize = () => {
      scheduleLayoutSync();
    };
    window.addEventListener('resize', handleResize);

    const resizeObserver = new ResizeObserver(() => {
      scheduleLayoutSync();
    });
    resizeObserver.observe(terminalRef.current);

    const mutationObserver = new MutationObserver(() => {
      if (terminalRef.current?.offsetParent !== null) {
        scheduleLayoutSync();
      }
    });
    if (terminalRef.current.parentElement) {
      mutationObserver.observe(terminalRef.current.parentElement, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      });
    }

    return () => {
      disposed = true;
      window.removeEventListener('resize', handleResize);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
      }
      resizeTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      scheduleLayoutSyncRef.current = null;
      notifyExit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'close' }));
      }
      ws.close();
      xterm.dispose();
    };
  }, [id, wsUrl, config.host, config.port, config.username]);

  useEffect(() => {
    scheduleLayoutSyncRef.current?.(true);
  }, [activationKey]);

  return (
    <div ref={terminalRef} style={{ width: '100%', height: '100%', background: bgEnabled ? 'transparent' : '#0b0f14' }} />
  );
};

export default SSHTerminal;
