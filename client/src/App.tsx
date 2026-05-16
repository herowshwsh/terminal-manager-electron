import React, { useState, useRef, useCallback } from 'react';
import { ConfigProvider, theme, Layout } from 'antd';
import { CloudServerOutlined, CodeOutlined, DesktopOutlined, LinkOutlined, PictureOutlined } from '@ant-design/icons';
import { ThemeProvider, useTheme } from './theme';
import TerminalTabs from './components/TerminalTabs';
import Sidebar from './components/Sidebar';
import CustomColorModal from './components/CustomColorModal';
import BackgroundManager from './components/BackgroundManager';
import { SSHConfig } from './components/SSHConnectionDialog';
import { upsertConnection, getActiveBackground, listBackgrounds, getBgOpacity, getBgTerminalEnabled } from './storage/localData';
import './App.css';

const { Content } = Layout;

interface SSHSession {
  sessionId: string;
  host: string;
  username: string;
  name: string;
}

interface OperationLog {
  id: string;
  time: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail: string;
}

interface ActiveContext {
  title: string;
  type: 'local' | 'ssh';
  host?: string;
  username?: string;
  totalTabs: number;
}

const TopStatusBar: React.FC<{
  activeContext: ActiveContext;
  sshSessions: SSHSession[];
  lastLog?: OperationLog;
  hasBgWallpaper?: boolean;
}> = ({ activeContext, sshSessions, lastLog, hasBgWallpaper }) => {
  const contextLabel = activeContext.type === 'ssh' && activeContext.host
    ? `${activeContext.username}@${activeContext.host}`
    : activeContext.title || '本地终端';

  return (
    <div className="ops-status-bar" style={hasBgWallpaper ? { background: 'rgba(13, 19, 26, 0.7)', backdropFilter: 'blur(8px)' } : {}}>
      <div className="ops-status-left">
        <div className="ops-status-title">
          {activeContext.type === 'ssh' ? <CloudServerOutlined /> : <DesktopOutlined />}
          <span>{contextLabel}</span>
        </div>
      </div>
      <div className="ops-status-metrics">
        <span className="ops-status-chip online"><LinkOutlined /> 已连接</span>
        {lastLog && (
          <span className={`ops-status-chip ${lastLog.level}`}>
            {lastLog.title}
          </span>
        )}
        <span className="ops-status-chip"><CloudServerOutlined /> {sshSessions.length}</span>
        <span className="ops-status-chip"><CodeOutlined /> {activeContext.totalTabs}</span>
      </div>
    </div>
  );
};

const AppContent: React.FC = () => {
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [bgManagerOpen, setBgManagerOpen] = useState(false);
  const [bgUrl, setBgUrl] = useState<string | null>(() => {
    const activeId = getActiveBackground();
    if (!activeId) return null;
    const bg = listBackgrounds().find((b) => b.id === activeId);
    return bg?.url || null;
  });
  const [bgOpacity, setBgOpacity] = useState(() => getBgOpacity());
  const [bgTerminalEnabled, setBgTerminalEnabled] = useState(() => getBgTerminalEnabled());
  const [sshSessions, setSSHSessions] = useState<SSHSession[]>([]);
  const [operationLogs, setOperationLogs] = useState<OperationLog[]>([
    {
      id: 'boot',
      time: new Date().toLocaleTimeString(),
      level: 'info',
      title: '工作台就绪',
      detail: '终端工作台已加载，等待本地命令或 SSH 连接。',
    },
  ]);
  const [activeContext, setActiveContext] = useState<ActiveContext>({
    title: '终端 1',
    type: 'local',
    totalTabs: 1,
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const runCommandRef = useRef<((cmd: string) => void) | null>(null);
  const { currentTheme } = useTheme();

  const addOperationLog = useCallback((level: OperationLog['level'], title: string, detail: string) => {
    setOperationLogs((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        time: new Date().toLocaleTimeString(),
        level,
        title,
        detail,
      },
      ...prev,
    ].slice(0, 80));
  }, []);

  const handleSSHConnecting = useCallback((config: SSHConfig) => {
    addOperationLog('info', '连接中', `${config.username}@${config.host}:${config.port || 22}`);
  }, [addOperationLog]);

  // SSH 连接成功回调（连接成功后才保存历史）
  const handleSSHConnected = useCallback((sessionId: string, config: SSHConfig) => {
    setSSHSessions((prev) => {
      const nextSession = {
        sessionId,
        host: config.host,
        username: config.username,
        name: config.name || `${config.username}@${config.host}`,
      };
      return [...prev.filter((session) => session.sessionId !== sessionId), nextSession];
    });
    addOperationLog('success', 'SSH 已连接', `${config.username}@${config.host}:${config.port || 22}`);
    upsertConnection({
      name: config.name || `${config.username}@${config.host}`,
      host: config.host,
      port: config.port || 22,
      username: config.username,
      authType: config.authType,
      password: config.password || '',
      privateKeyPath: config.privateKeyPath || '',
    });
  }, [addOperationLog]);

  const handleRunCommand = useCallback((cmd: string) => {
    runCommandRef.current?.(cmd);
  }, []);

  const handleSSHDisconnected = useCallback((sessionId: string) => {
    setSSHSessions((prev) => {
      const removed = prev.find((session) => session.sessionId === sessionId);
      if (removed) {
        addOperationLog('warning', 'SSH 已断开', `${removed.username}@${removed.host}`);
      }
      return prev.filter((session) => session.sessionId !== sessionId);
    });
  }, [addOperationLog]);

  const handleSSHConnectionError = useCallback((sessionId: string, config: SSHConfig, message: string) => {
    setSSHSessions((prev) => prev.filter((session) => session.sessionId !== sessionId));
    addOperationLog('error', 'SSH 连接失败', `${config.username}@${config.host}:${config.port || 22} - ${message}`);
  }, [addOperationLog]);

  return (
    <ConfigProvider
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: currentTheme.colors.primary,
          colorBgContainer: currentTheme.colors.bgSidebar,
          colorBgElevated: currentTheme.colors.bgSidebar,
          colorBorder: currentTheme.colors.border,
          borderRadius: 8,
        },
      }}
    >
      <Layout className={`app-layout${bgUrl ? ' has-bg-wallpaper' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}`} style={{ height: '100vh', display: 'flex', flexDirection: 'row', position: 'relative' }}>
        {bgUrl && (
          <div className="bg-wallpaper" style={{ backgroundImage: `url(${bgUrl})`, opacity: bgOpacity / 100 }} />
        )}
        <Sidebar
          visible={!sidebarCollapsed}
          onToggle={() => {}}
          onRunCommand={handleRunCommand}
          onOpenCustom={() => setCustomModalOpen(true)}
          onOpenBackground={() => setBgManagerOpen(true)}
          sshSessions={sshSessions}
          hasBgWallpaper={!!bgUrl}
        />
        <Content style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
          <TopStatusBar activeContext={activeContext} sshSessions={sshSessions} lastLog={operationLogs[0]} hasBgWallpaper={!!bgUrl} />
          <TerminalTabs
            showSidebar={!sidebarCollapsed}
            onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
            onSendCommand={(fn) => { runCommandRef.current = fn; }}
            onSSHConnecting={handleSSHConnecting}
            onSSHConnected={handleSSHConnected}
            onSSHDisconnected={handleSSHDisconnected}
            onSSHConnectionError={handleSSHConnectionError}
            onActiveContextChange={setActiveContext}
            operationLogs={operationLogs}
            bgUrl={bgUrl}
            bgOpacity={bgOpacity}
            bgTerminalEnabled={bgTerminalEnabled}
            onBgTerminalToggle={(val) => setBgTerminalEnabled(val)}
          />
        </Content>
      </Layout>
      <CustomColorModal open={customModalOpen} onClose={() => setCustomModalOpen(false)} />
      <BackgroundManager
        visible={bgManagerOpen}
        onClose={() => setBgManagerOpen(false)}
        onChange={(url) => setBgUrl(url)}
        onOpacityChange={(val) => setBgOpacity(val)}
      />
    </ConfigProvider>
  );
};

const App: React.FC = () => (
  <ThemeProvider>
    <AppContent />
  </ThemeProvider>
);

export default App;
