import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Button, Input, Select, Space, Tag, Tooltip, Switch, Badge, Spin, message as antMessage,
} from 'antd';
import {
  PlayCircleOutlined, PauseCircleOutlined, ClearOutlined,
  SearchOutlined, ArrowDownOutlined, FileTextOutlined,
  DisconnectOutlined, LoadingOutlined, CloseCircleOutlined,
} from '@ant-design/icons';

interface SSHSession {
  sessionId: string;
  host: string;
  username: string;
  name: string;
}

interface LogLine {
  id: number;
  text: string;
  timestamp: number;
}

interface CommonLogPath {
  path: string;
  label: string;
  description: string;
}

interface LogViewerProps {
  sshSessions: SSHSession[];
}

// 日志级别检测和颜色
const LOG_LEVELS: Record<string, { color: string; bg: string }> = {
  ERROR: { color: '#ff4d4f', bg: 'rgba(255,77,79,0.08)' },
  FATAL: { color: '#ff4d4f', bg: 'rgba(255,77,79,0.08)' },
  CRITICAL: { color: '#ff4d4f', bg: 'rgba(255,77,79,0.08)' },
  WARN: { color: '#faad14', bg: 'rgba(250,173,20,0.08)' },
  WARNING: { color: '#faad14', bg: 'rgba(250,173,20,0.08)' },
  INFO: { color: '#52c41a', bg: 'rgba(82,196,26,0.06)' },
  DEBUG: { color: '#8c8c8c', bg: 'rgba(140,140,140,0.06)' },
  TRACE: { color: '#8c8c8c', bg: 'rgba(140,140,140,0.06)' },
};

function detectLogLevel(text: string): string | null {
  const upper = text.toUpperCase();
  for (const level of Object.keys(LOG_LEVELS)) {
    // 匹配 [ERROR], ERROR:, ERROR , etc.
    if (new RegExp(`\\b${level}\\b|\\[${level}\\]`, 'i').test(upper)) {
      return level;
    }
  }
  return null;
}

// 高亮关键词
function highlightText(text: string, keyword: string): React.ReactNode {
  if (!keyword) return text;
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return parts.map((part, i) =>
    regex.test(part) ? (
      <span key={i} style={{ background: '#faad14', color: '#000', padding: '0 2px', borderRadius: 2 }}>
        {part}
      </span>
    ) : (
      part
    )
  );
}

// 日志行组件（memo 优化）
const LogLineItem: React.FC<{
  line: LogLine;
  lineNum: number;
  keyword: string;
}> = React.memo(({ line, lineNum, keyword }) => {
  const level = detectLogLevel(line.text);
  const style = level ? LOG_LEVELS[level] : null;

  return (
    <div
      style={{
        display: 'flex',
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace",
        fontSize: 12,
        lineHeight: '20px',
        borderBottom: '1px solid rgba(255,255,255,0.03)',
        background: style?.bg || 'transparent',
        minHeight: 20,
      }}
    >
      {/* 行号 */}
      <span
        style={{
          flexShrink: 0,
          width: 50,
          textAlign: 'right',
          paddingRight: 12,
          color: '#4a4a4a',
          userSelect: 'none',
          fontSize: 11,
        }}
      >
        {lineNum}
      </span>
      {/* 日志级别标签 */}
      {level && (
        <span
          style={{
            flexShrink: 0,
            width: 60,
            textAlign: 'center',
            color: style?.color || '#d4d4d4',
            fontWeight: 600,
            fontSize: 10,
            userSelect: 'none',
            paddingTop: 1,
          }}
        >
          {level}
        </span>
      )}
      {/* 日志内容 */}
      <span
        style={{
          flex: 1,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-all',
          color: style?.color || '#d4d4d4',
          paddingLeft: level ? 0 : 60, // 对齐
        }}
      >
        {highlightText(line.text, keyword)}
      </span>
    </div>
  );
});

LogLineItem.displayName = 'LogLineItem';

const MAX_DISPLAY_LINES = 1000;

const LogViewer: React.FC<LogViewerProps> = ({ sshSessions }) => {
  const [selectedSession, setSelectedSession] = useState<string>('');
  const [filePath, setFilePath] = useState<string>('');
  const [keyword, setKeyword] = useState<string>('');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [logLines, setLogLines] = useState<LogLine[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const [isPaused, setIsPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [commonPaths, setCommonPaths] = useState<CommonLogPath[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);
  const logContainerRef = useRef<HTMLDivElement>(null);
  const lineIdRef = useRef(0);
  const pendingLinesRef = useRef<LogLine[]>([]);
  const rafRef = useRef<number | null>(null);

  // 获取常见日志路径
  useEffect(() => {
    fetch('/api/logs/common-paths')
      .then(r => r.json())
      .then(setCommonPaths)
      .catch(() => {});
  }, []);

  // 自动选择第一个 SSH session
  useEffect(() => {
    if (sshSessions.length > 0 && !selectedSession) {
      setSelectedSession(sshSessions[0].sessionId);
    }
  }, [sshSessions, selectedSession]);

  // 批量刷新日志行（性能优化）
  const flushPendingLines = useCallback(() => {
    if (pendingLinesRef.current.length === 0) return;
    setLogLines(prev => {
      const newLines = [...prev, ...pendingLinesRef.current];
      pendingLinesRef.current = [];
      // 限制显示行数
      if (newLines.length > MAX_DISPLAY_LINES) {
        return newLines.slice(newLines.length - MAX_DISPLAY_LINES);
      }
      return newLines;
    });
    rafRef.current = null;
  }, []);

  // 自动滚动到底部
  useEffect(() => {
    if (autoScroll && !isPaused && logContainerRef.current) {
      requestAnimationFrame(() => {
        if (logContainerRef.current) {
          logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
        }
      });
    }
  }, [logLines, autoScroll, isPaused]);

  // 检测用户是否手动滚动
  const handleScroll = useCallback(() => {
    if (!logContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = logContainerRef.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 50;
    if (!isAtBottom) {
      setAutoScroll(false);
    }
  }, []);

  // 连接日志流
  const startLog = useCallback(() => {
    if (!selectedSession || !filePath) {
      antMessage.warning('请选择 SSH 连接并输入文件路径');
      return;
    }

    // 关闭已有连接
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    setConnectionStatus('connecting');
    setErrorMsg('');
    setLogLines([]);
    lineIdRef.current = 0;
    pendingLinesRef.current = [];

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${wsProtocol}//${window.location.host}/logs`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({
        type: 'start',
        sessionId: selectedSession,
        filePath,
        keyword: keyword || undefined,
      }));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        switch (data.type) {
          case 'started':
            setConnectionStatus('connected');
            break;
          case 'log':
            if (!isPaused) {
              const newLine: LogLine = {
                id: ++lineIdRef.current,
                text: data.data,
                timestamp: Date.now(),
              };
              pendingLinesRef.current.push(newLine);
              if (!rafRef.current) {
                rafRef.current = requestAnimationFrame(flushPendingLines);
              }
            }
            break;
          case 'error':
            setConnectionStatus('error');
            setErrorMsg(data.data);
            antMessage.error(data.data);
            break;
          case 'stopped':
            setConnectionStatus('disconnected');
            break;
        }
      } catch (e) {
        console.error('日志 WebSocket 解析错误:', e);
      }
    };

    ws.onerror = () => {
      setConnectionStatus('error');
      setErrorMsg('WebSocket 连接失败');
    };

    ws.onclose = () => {
      if (connectionStatus === 'connecting' || connectionStatus === 'connected') {
        setConnectionStatus('disconnected');
      }
    };
  }, [selectedSession, filePath, keyword, isPaused, flushPendingLines]);

  // 停止日志流
  const stopLog = useCallback(() => {
    if (wsRef.current) {
      if (wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'stop' }));
      }
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnectionStatus('disconnected');
  }, []);

  // 清空日志
  const clearLogs = useCallback(() => {
    setLogLines([]);
    lineIdRef.current = 0;
    pendingLinesRef.current = [];
  }, []);

  // 滚动到底部
  const scrollToBottom = useCallback(() => {
    setAutoScroll(true);
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, []);

  // 组件卸载时清理
  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  // 过滤后的日志行（前端搜索高亮）
  const displayLines = useMemo(() => {
    if (!searchKeyword) return logLines;
    const lower = searchKeyword.toLowerCase();
    return logLines.filter(line => line.text.toLowerCase().includes(lower));
  }, [logLines, searchKeyword]);

  const statusColor = {
    disconnected: '#8c8c8c',
    connecting: '#faad14',
    connected: '#52c41a',
    error: '#ff4d4f',
  }[connectionStatus];

  const statusText = {
    disconnected: '未连接',
    connecting: '连接中...',
    connected: '实时监听中',
    error: '连接错误',
  }[connectionStatus];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#0a0a1a' }}>
      {/* 顶部控制栏 */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          background: 'rgba(255,255,255,0.02)',
        }}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={8}>
          <Space style={{ width: '100%' }} wrap>
            {/* SSH 连接选择 */}
            <Select
              placeholder="选择 SSH 连接"
              style={{ width: 200 }}
              value={selectedSession || undefined}
              onChange={setSelectedSession}
              size="small"
              options={sshSessions.map(s => ({
                value: s.sessionId,
                label: `${s.name}`,
              }))}
            />

            {/* 文件路径输入 */}
            <Select
              showSearch
              placeholder="输入或选择日志文件路径"
              style={{ width: 350 }}
              value={filePath || undefined}
              onChange={setFilePath}
              size="small"
              options={commonPaths.map(p => ({
                value: p.path,
                label: (
                  <span>
                    <FileTextOutlined style={{ marginRight: 6, color: '#1890ff' }} />
                    {p.label}
                    <span style={{ color: '#8c8c8c', marginLeft: 8, fontSize: 11 }}>{p.path}</span>
                  </span>
                ),
              }))}
              dropdownRender={(menu) => (
                <>
                  {menu}
                  <div style={{ padding: '4px 8px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                    <Input
                      size="small"
                      placeholder="自定义路径..."
                      value={filePath}
                      onChange={e => setFilePath(e.target.value)}
                      onPressEnter={startLog}
                    />
                  </div>
                </>
              )}
            />

            {/* 开始/停止按钮 */}
            {connectionStatus === 'disconnected' || connectionStatus === 'error' ? (
              <Button
                type="primary"
                icon={<PlayCircleOutlined />}
                onClick={startLog}
                size="small"
                disabled={!selectedSession || !filePath}
              >
                开始监听
              </Button>
            ) : connectionStatus === 'connecting' ? (
              <Button icon={<LoadingOutlined />} size="small" disabled>
                连接中...
              </Button>
            ) : (
              <Button
                danger
                icon={<DisconnectOutlined />}
                onClick={stopLog}
                size="small"
              >
                停止
              </Button>
            )}
          </Space>

          {/* 工具栏 */}
          <Space size={8}>
            <Input
              placeholder="搜索关键词..."
              prefix={<SearchOutlined style={{ color: '#8c8c8c' }} />}
              value={searchKeyword}
              onChange={e => setSearchKeyword(e.target.value)}
              size="small"
              style={{ width: 200 }}
              allowClear
            />

            <Tooltip title={isPaused ? '继续滚动' : '暂停滚动'}>
              <Button
                size="small"
                icon={isPaused ? <PlayCircleOutlined /> : <PauseCircleOutlined />}
                onClick={() => setIsPaused(!isPaused)}
                type={isPaused ? 'primary' : 'default'}
              >
                {isPaused ? '继续' : '暂停'}
              </Button>
            </Tooltip>

            <Tooltip title="清空屏幕">
              <Button size="small" icon={<ClearOutlined />} onClick={clearLogs}>
                清空
              </Button>
            </Tooltip>

            <Tooltip title={autoScroll ? '关闭自动滚动' : '开启自动滚动'}>
              <Space size={4}>
                <Switch
                  size="small"
                  checked={autoScroll}
                  onChange={setAutoScroll}
                />
                <span style={{ fontSize: 12, color: '#8c8c8c' }}>自动滚动</span>
              </Space>
            </Tooltip>

            {!autoScroll && (
              <Tooltip title="滚动到底部">
                <Button
                  size="small"
                  icon={<ArrowDownOutlined />}
                  onClick={scrollToBottom}
                />
              </Tooltip>
            )}
          </Space>

          {/* 服务端关键词过滤 */}
          {connectionStatus === 'disconnected' && (
            <Space size={8}>
              <span style={{ fontSize: 12, color: '#8c8c8c' }}>服务端过滤：</span>
              <Input
                placeholder="服务端 grep 关键词（可选）"
                value={keyword}
                onChange={e => setKeyword(e.target.value)}
                size="small"
                style={{ width: 200 }}
                allowClear
              />
            </Space>
          )}
        </Space>
      </div>

      {/* 日志显示区域 */}
      <div
        ref={logContainerRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '4px 0',
          position: 'relative',
        }}
      >
        {connectionStatus === 'connecting' && (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin tip="正在连接..." />
          </div>
        )}

        {connectionStatus === 'error' && (
          <div style={{ textAlign: 'center', padding: 40, color: '#ff4d4f' }}>
            <CloseCircleOutlined style={{ fontSize: 32, marginBottom: 12 }} />
            <div>{errorMsg || '连接失败'}</div>
          </div>
        )}

        {connectionStatus === 'disconnected' && logLines.length === 0 && (
          <div style={{ textAlign: 'center', padding: 60, color: '#4a4a4a' }}>
            <FileTextOutlined style={{ fontSize: 48, marginBottom: 16, opacity: 0.3 }} />
            <div style={{ fontSize: 14 }}>选择 SSH 连接和日志文件路径，点击「开始监听」</div>
            <div style={{ fontSize: 12, marginTop: 8, color: '#3a3a3a' }}>类似 tail -f 的实时日志查看</div>
          </div>
        )}

        {displayLines.map((line, idx) => (
          <LogLineItem
            key={line.id}
            line={line}
            lineNum={line.id}
            keyword={searchKeyword}
          />
        ))}
      </div>

      {/* 底部状态栏 */}
      <div
        style={{
          padding: '6px 16px',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          background: 'rgba(255,255,255,0.02)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
          color: '#8c8c8c',
        }}
      >
        <Space size={16}>
          <Badge color={statusColor} text={<span style={{ color: statusColor }}>{statusText}</span>} />
          {connectionStatus === 'connected' && filePath && (
            <span style={{ color: '#4a4a4a' }}>
              <FileTextOutlined style={{ marginRight: 4 }} />
              {filePath}
            </span>
          )}
        </Space>
        <Space size={16}>
          {searchKeyword && (
            <span>
              <SearchOutlined style={{ marginRight: 4 }} />
              搜索: {displayLines.length} / {logLines.length}
            </span>
          )}
          <span>行数: {logLines.length}</span>
          {isPaused && <Tag color="warning">已暂停</Tag>}
        </Space>
      </div>
    </div>
  );
};

export default LogViewer;
