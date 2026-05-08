import React, { useEffect, useRef, useCallback } from 'react';
import { Terminal as XTerminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { WebLinksAddon } from 'xterm-addon-web-links';

interface TerminalProps {
  id: string;
  wsUrl: string;
  activationKey?: number;
  onReady?: (sendInput: (data: string) => void) => void;
  onExit?: (exitCode: number) => void;
}

const TerminalComponent: React.FC<TerminalProps> = ({ id, wsUrl, activationKey, onReady, onExit }) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const scheduleLayoutSyncRef = useRef<(() => void) | null>(null);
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

    const xterm = new XTerminal({
      theme: {
        background: '#0b0f14',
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
      fontFamily: "'Monaco', 'Menlo', 'Ubuntu Mono', 'Consolas', monospace",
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

    const syncTerminalLayout = (notifyServer = true) => {
      if (disposed || !terminalRef.current) return false;

      const rect = terminalRef.current.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return false;

      fitAddon.fit();

      if (notifyServer && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'resize', cols: xterm.cols, rows: xterm.rows }));
      }

      return true;
    };

    const scheduleLayoutSync = () => {
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
      }
      resizeTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      resizeTimersRef.current = [];

      resizeRafRef.current = requestAnimationFrame(() => {
        syncTerminalLayout();
      });

      [60, 180, 360, 720].forEach((delay) => {
        const timer = window.setTimeout(() => {
          syncTerminalLayout();
        }, delay);
        resizeTimersRef.current.push(timer);
      });
    };
    scheduleLayoutSyncRef.current = scheduleLayoutSync;

    scheduleLayoutSync();

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      syncTerminalLayout(false);
      ws.send(JSON.stringify({ type: 'create', id, cols: xterm.cols, rows: xterm.rows }));
      scheduleLayoutSync();
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'output') xterm.write(data.data);
        else if (data.type === 'error') {
          xterm.write(`\r\n\x1b[31m[错误] ${data.data}\x1b[0m\r\n`);
        }
        else if (data.type === 'created') {
          scheduleLayoutSync();
          onReady?.(sendInput);
        }
        else if (data.type === 'exit') {
          xterm.write('\r\n\x1b[33m[进程已退出，退出码: ' + data.exitCode + ']\x1b[0m\r\n');
          onExit?.(data.exitCode);
        }
      } catch (e) {}
    };

    ws.onclose = () => xterm.write('\r\n\x1b[31m[连接已断开]\x1b[0m\r\n');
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
      ws.close();
      xterm.dispose();
    };
  }, [id, wsUrl]);

  useEffect(() => {
    scheduleLayoutSyncRef.current?.();
  }, [activationKey]);

  return (
    <div ref={terminalRef} style={{ width: '100%', height: '100%', background: '#0b0f14' }} />
  );
};

export default TerminalComponent;
