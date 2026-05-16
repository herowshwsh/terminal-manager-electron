import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Input, Button, Tooltip, message } from 'antd';
import { PlusOutlined, CloseOutlined, SendOutlined, CloudOutlined, FullscreenOutlined, FullscreenExitOutlined, PictureOutlined } from '@ant-design/icons';
import { v4 as uuidv4 } from 'uuid';
import SplitTerminal, { SplitTerminalHandle } from './SplitTerminal';
import SSHConnectionDialog, { SSHConfig } from './SSHConnectionDialog';
import UploadAttachment, { UploadedFile } from './UploadAttachment';
import { backendSshWsUrl, backendWsUrl } from '../config';
import { setBgTerminalEnabled } from '../storage/localData';
import { addHistoryEntry } from '../storage/localData';

interface Tab {
  id: string;
  title: string;
  closable: boolean;
  type: 'local' | 'ssh';
  sshConfig?: SSHConfig;
}

interface TerminalTabsProps {
  showSidebar: boolean;
  onToggleSidebar: () => void;
  onSendCommand?: (sendFn: (cmd: string) => void) => void;
  onSSHConnecting?: (config: SSHConfig) => void;
  onSSHConnected?: (sessionId: string, config: SSHConfig) => void;
  onSSHDisconnected?: (sessionId: string) => void;
  onSSHConnectionError?: (sessionId: string, config: SSHConfig, message: string) => void;
  onActiveContextChange?: (context: {
    title: string;
    type: 'local' | 'ssh';
    host?: string;
    username?: string;
    totalTabs: number;
  }) => void;
  operationLogs?: Array<{
    id: string;
    time: string;
    level: 'info' | 'success' | 'warning' | 'error';
    title: string;
    detail: string;
  }>;
  bgUrl?: string | null;
  bgOpacity?: number;
  bgTerminalEnabled?: boolean;
  onBgTerminalToggle?: (enabled: boolean) => void;
}

const TerminalTabs: React.FC<TerminalTabsProps> = ({ showSidebar, onToggleSidebar, onSendCommand, onSSHConnecting, onSSHConnected, onSSHDisconnected, onSSHConnectionError, onActiveContextChange, operationLogs = [], bgUrl, bgOpacity = 15, bgTerminalEnabled = false, onBgTerminalToggle }) => {
  const [tabs, setTabs] = useState<Tab[]>([
    { id: uuidv4(), title: '终端 1', closable: true, type: 'local' },
  ]);
  const [activeTab, setActiveTab] = useState<string>(tabs[0].id);
  const [quickCommand, setQuickCommand] = useState('');
  const [dragOverTerminal, setDragOverTerminal] = useState(false);
  const [sshDialogOpen, setSSHDialogOpen] = useState(false);
  const [activationNonce, setActivationNonce] = useState(0);
  const [logsExpanded, setLogsExpanded] = useState(true);
  const dragCounterRef = useRef(0);
  const tabCounter = useRef(1);
  const sshTabCounter = useRef(0);

  // 分屏相关 refs
  const splitTerminalRefs = useRef<Map<string, SplitTerminalHandle>>(new Map());
  const terminalSendInputMap = useRef<Map<string, (data: string) => void>>(new Map());
  const lastFocusedSendInput = useRef<((data: string) => void) | null>(null);

  useEffect(() => {
    if (onSendCommand) {
      onSendCommand((cmd: string) => {
        if (lastFocusedSendInput.current) {
          addHistoryEntry({ command: cmd });
          lastFocusedSendInput.current(cmd + '\n');
        }
      });
    }
  }, [onSendCommand]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      setActivationNonce((nonce) => nonce + 1);
    });
    const timer = window.setTimeout(() => {
      setActivationNonce((nonce) => nonce + 1);
    }, 180);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [activeTab, tabs.length]);

  useEffect(() => {
    const active = tabs.find((tab) => tab.id === activeTab);
    if (!active || !onActiveContextChange) return;

    onActiveContextChange({
      title: active.title,
      type: active.type,
      host: active.sshConfig?.host,
      username: active.sshConfig?.username,
      totalTabs: tabs.length,
    });
  }, [activeTab, tabs, onActiveContextChange]);

  // 注册/注销 SplitTerminal ref
  const registerSplitRef = useCallback((tabId: string, ref: SplitTerminalHandle | null) => {
    if (ref) {
      splitTerminalRefs.current.set(tabId, ref);
    } else {
      splitTerminalRefs.current.delete(tabId);
    }
  }, []);

  // 获取当前活动 tab 的 SplitTerminal handle
  const getActiveSplitRef = useCallback((): SplitTerminalHandle | null => {
    return splitTerminalRefs.current.get(activeTab) || null;
  }, [activeTab]);

  // 新建本地终端标签
  const addTab = useCallback(() => {
    tabCounter.current += 1;
    const newTab: Tab = {
      id: uuidv4(),
      title: `终端 ${tabCounter.current}`,
      closable: true,
      type: 'local',
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTab(newTab.id);
  }, []);

  // 新建 SSH 终端标签
  const addSSHTab = useCallback((config: SSHConfig) => {
    sshTabCounter.current += 1;
    const tabId = uuidv4();
    const newTab: Tab = {
      id: tabId,
      title: config.name || `${config.username}@${config.host}`,
      closable: true,
      type: 'ssh',
      sshConfig: config,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTab(tabId);
  }, []);

  const closeTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const newTabs = prev.filter((t) => t.id !== tabId);
        if (newTabs.length === 0) {
          tabCounter.current += 1;
          const fallbackTab: Tab = {
            id: uuidv4(),
            title: `终端 ${tabCounter.current}`,
            closable: true,
            type: 'local',
          };
          setActiveTab(fallbackTab.id);
          return [fallbackTab];
        }
        if (activeTab === tabId) {
          const closedIndex = prev.findIndex((t) => t.id === tabId);
          const newActiveIndex = Math.min(closedIndex, newTabs.length - 1);
          setActiveTab(newTabs[newActiveIndex].id);
        }
        return newTabs;
      });
    },
    [tabs.length, activeTab]
  );

  const handleQuickCommand = useCallback(() => {
    if (!quickCommand.trim()) return;
    if (lastFocusedSendInput.current) {
      addHistoryEntry({ command: quickCommand });
      lastFocusedSendInput.current(quickCommand + '\n');
      setQuickCommand('');
    }
  }, [quickCommand]);

  const handleUploaded = useCallback((file: UploadedFile) => {
    setQuickCommand(file.path);
  }, []);

  // 拖拽文件到终端区域
  const handleTerminalDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleTerminalDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (dragCounterRef.current === 1) {
      setDragOverTerminal(true);
    }
  }, []);

  const handleTerminalDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current === 0) {
      setDragOverTerminal(false);
    }
  }, []);

  const handleTerminalDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setDragOverTerminal(false);
    const file = e.dataTransfer.files[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      const uploaded: UploadedFile = await res.json();
      if (uploaded.path) {
        setQuickCommand(uploaded.path);
        message.success(`已上传: ${uploaded.originalName}`);
      }
    } catch {
      message.error('上传失败');
    }
  }, []);

  // SSH 连接成功回调
  const handleSSHConnect = useCallback((config: SSHConfig) => {
    onSSHConnecting?.(config);
    addSSHTab(config);
    setSSHDialogOpen(false);
    message.success(`正在连接 ${config.username}@${config.host}...`);
  }, [addSSHTab, onSSHConnecting]);

  // 快捷键处理
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 分屏快捷键（优先级高于标签快捷键）
      const activeSplitRef = splitTerminalRefs.current.get(activeTab);
      if (!activeSplitRef) return;

      // Ctrl+\ → 水平分屏（左右）
      if (e.ctrlKey && e.key === '\\') {
        e.preventDefault();
        activeSplitRef.splitHorizontal();
        return;
      }

      // Ctrl+Shift+\ → 垂直分屏（上下）
      if (e.ctrlKey && e.shiftKey && e.key === '|') {
        e.preventDefault();
        activeSplitRef.splitVertical();
        return;
      }

      // Ctrl+W → 关闭当前分屏面板（如果只剩一个面板则关闭标签）
      if (e.ctrlKey && e.key === 'w') {
        e.preventDefault();
        const closed = activeSplitRef.closeFocused();
        if (!closed) {
          // 只剩一个面板，关闭整个标签
          if (tabs.length > 1) {
            closeTab(activeTab);
          }
        }
        return;
      }

      // Ctrl+方向键 → 切换焦点
      if (e.ctrlKey && e.altKey) {
        switch (e.key) {
          case 'ArrowLeft':
            e.preventDefault();
            activeSplitRef.moveFocusLeft();
            return;
          case 'ArrowRight':
            e.preventDefault();
            activeSplitRef.moveFocusRight();
            return;
          case 'ArrowUp':
            e.preventDefault();
            activeSplitRef.moveFocusUp();
            return;
          case 'ArrowDown':
            e.preventDefault();
            activeSplitRef.moveFocusDown();
            return;
        }
      }

      // 标签快捷键
      if (e.ctrlKey && e.key === 't') {
        e.preventDefault();
        addTab();
      }
      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        const currentIndex = tabs.findIndex((t) => t.id === activeTab);
        const nextIndex = e.shiftKey
          ? (currentIndex - 1 + tabs.length) % tabs.length
          : (currentIndex + 1) % tabs.length;
        setActiveTab(tabs[nextIndex].id);
      }
      // Ctrl+B → 切换侧边栏
      if (e.ctrlKey && e.key === 'b') {
        e.preventDefault();
        onToggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [addTab, closeTab, tabs, activeTab, onToggleSidebar]);

  // 首次输入重命名标签
  const handleFirstInput = useCallback((input: string) => {
    // 取命令的第一段作为标签名
    const name = input.split(/\s+/)[0] || input;
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTab && tab.type === 'local' && /^终端 \d+$/.test(tab.title)
          ? { ...tab, title: name }
          : tab
      )
    );
  }, [activeTab]);

  return (
    <div
      className={`terminal-area${bgUrl && bgTerminalEnabled ? ' terminal-bg-area' : ''}`}
      style={bgUrl && bgTerminalEnabled ? { '--term-bg-url': `url(${bgUrl})`, '--term-bg-opacity': bgOpacity / 100 } as React.CSSProperties : undefined}
    >
      {/* 终端标签栏 */}
      <div className="terminal-tabs">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`terminal-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.type === 'ssh' && (
              <CloudOutlined style={{ fontSize: 12, color: '#52c41a', marginRight: 4 }} />
            )}
            <span>{tab.title}</span>
            {tab.closable && (
              <span className="close-btn" onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}>
                <CloseOutlined />
              </span>
            )}
          </div>
        ))}
        <Tooltip title="新建终端 (Ctrl+T)">
          <button className="add-tab-btn" onClick={addTab}><PlusOutlined /></button>
        </Tooltip>
        <Tooltip title="新建 SSH 终端">
          <button className="add-tab-btn" onClick={() => setSSHDialogOpen(true)}>
            <CloudOutlined />
          </button>
        </Tooltip>
        <Tooltip title={showSidebar ? '收起侧边栏 (Ctrl+B)' : '展开侧边栏 (Ctrl+B)'}>
          <button className="add-tab-btn" onClick={onToggleSidebar}>
            {showSidebar ? <FullscreenOutlined /> : <FullscreenExitOutlined />}
          </button>
        </Tooltip>
        {bgUrl && (
          <Tooltip title={bgTerminalEnabled ? '关闭终端背景' : '开启终端背景'}>
            <button
              className={`add-tab-btn ${bgTerminalEnabled ? 'bg-toggle-active' : ''}`}
              onClick={() => {
                const next = !bgTerminalEnabled;
                setBgTerminalEnabled(next);
                onBgTerminalToggle?.(next);
              }}
            >
              <PictureOutlined />
            </button>
          </Tooltip>
        )}
        <div style={{ flex: 1 }} />
      </div>

      {/* 终端内容区 */}
      <div
        className={`terminal-content ${dragOverTerminal ? 'drag-over' : ''}`}
        onDragEnter={handleTerminalDragEnter}
        onDragOver={handleTerminalDragOver}
        onDragLeave={handleTerminalDragLeave}
        onDrop={handleTerminalDrop}
      >
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`terminal-panel ${activeTab === tab.id ? 'active' : ''}`}
          >
            <SplitTerminal
              ref={(ref) => registerSplitRef(tab.id, ref)}
              tabId={tab.id}
              tabType={tab.type}
              sshConfig={tab.sshConfig}
              activationKey={activeTab === tab.id ? activationNonce : 0}
              wsUrl={backendWsUrl}
              sshWsUrl={backendSshWsUrl}
              terminalSendInputMap={terminalSendInputMap}
              lastFocusedSendInput={lastFocusedSendInput}
              onSSHConnected={onSSHConnected}
              onSSHDisconnected={onSSHDisconnected}
              onSSHConnectionError={onSSHConnectionError}
              onFirstInput={tab.type === 'local' ? handleFirstInput : undefined}
              bgEnabled={!!bgUrl && bgTerminalEnabled}
            />
          </div>
        ))}
        {dragOverTerminal && (
          <div className="drag-overlay">
            <div className="drag-overlay-content">
              <span className="drag-icon">📎</span>
              <span>松开以上传文件</span>
            </div>
          </div>
        )}
      </div>

      {/* 快速命令输入栏 */}
      <div className="command-input-bar">
        <UploadAttachment onUploaded={handleUploaded} />
        <Input
          value={quickCommand}
          onChange={(e) => setQuickCommand(e.target.value)}
          placeholder="输入命令，按 Enter 执行..."
          onPressEnter={handleQuickCommand}
          className="command-input"
          prefix={<span style={{ color: 'var(--color-primary)', fontFamily: 'monospace' }}>$</span>}
        />
        <Button type="primary" icon={<SendOutlined />} onClick={handleQuickCommand} disabled={!quickCommand.trim()}>执行</Button>
      </div>

      <div className={`ops-log-panel ${logsExpanded ? 'expanded' : 'collapsed'}`}>
        <div className="ops-log-header" onClick={() => setLogsExpanded((v) => !v)}>
          <span>操作日志</span>
          <span className="ops-log-toggle">
            {operationLogs.length} 条 {logsExpanded ? '▼' : '▲'}
          </span>
        </div>
        {logsExpanded && (
          <div className="ops-log-list">
            {operationLogs.slice(0, 8).map((log) => (
              <div key={log.id} className={`ops-log-item ${log.level}`}>
                <span className="ops-log-time">{log.time}</span>
                <span className="ops-log-title">{log.title}</span>
                <span className="ops-log-detail">{log.detail}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SSH 连接弹窗 */}
      <SSHConnectionDialog
        open={sshDialogOpen}
        onClose={() => setSSHDialogOpen(false)}
        onConnect={handleSSHConnect}
      />
    </div>
  );
};

export default TerminalTabs;
