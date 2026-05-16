import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Button, Input, message, Popconfirm, Empty, Tooltip, Drawer } from 'antd';
import {
  StarOutlined, DeleteOutlined, CopyOutlined,
  PlusOutlined, SearchOutlined, ThunderboltOutlined,
  CloudOutlined, FolderOutlined, SwapOutlined,
  DashboardOutlined, FileTextOutlined, ClockCircleOutlined, CodeOutlined,
  ConsoleSqlOutlined, PictureOutlined,
} from '@ant-design/icons';
import ThemeSwitcher from './ThemeSwitcher';
import FileManager from './FileManager';
import MonitorPanel from './MonitorPanel';
import LogViewer from './LogViewer';
import CronManager from './CronManager';
import SnippetLibrary from './SnippetLibrary';
import {
  addCommand as saveCommand,
  listCommands,
  removeCommand,
  type CommandItem,
} from '../storage/localData';

interface SSHSession {
  sessionId: string;
  host: string;
  username: string;
  name: string;
}

interface SidebarProps {
  visible: boolean;
  onToggle: () => void;
  onRunCommand?: (cmd: string) => void;
  onOpenCustom?: () => void;
  onOpenBackground?: () => void;
  sshSessions?: SSHSession[];
  hasBgWallpaper?: boolean;
}

const VirtualPet: React.FC = () => {
  const [blink, setBlink] = useState(false);
  const [bounce, setBounce] = useState(false);

  useEffect(() => {
    const blinkInterval = setInterval(() => {
      setBlink(true);
      setTimeout(() => setBlink(false), 200);
    }, 3000 + Math.random() * 2000);

    const bounceInterval = setInterval(() => {
      setBounce(true);
      setTimeout(() => setBounce(false), 600);
    }, 5000 + Math.random() * 3000);

    return () => {
      clearInterval(blinkInterval);
      clearInterval(bounceInterval);
    };
  }, []);

  return (
    <div className="pet-container">
      <div className={`pet-body ${bounce ? 'bounce' : ''}`}>
        <div className="pet-hair">
          <div className="pet-hair-strand strand-1"></div>
          <div className="pet-hair-strand strand-2"></div>
          <div className="pet-hair-strand strand-3"></div>
        </div>
        <div className="pet-face">
          <div className="pet-eyes">
            <div className={`pet-eye ${blink ? 'blink' : ''}`}>
              <div className="pet-pupil"></div>
              <div className="pet-eye-shine"></div>
            </div>
            <div className={`pet-eye ${blink ? 'blink' : ''}`}>
              <div className="pet-pupil"></div>
              <div className="pet-eye-shine"></div>
            </div>
          </div>
          <div className="pet-cheeks">
            <div className="pet-cheek left"></div>
            <div className="pet-cheek right"></div>
          </div>
          <div className="pet-mouth">
            <div className="pet-mouth-inner"></div>
          </div>
        </div>
        <div className="pet-outfit">
          <div className="pet-collar"></div>
          <div className="pet-button btn-1"></div>
          <div className="pet-button btn-2"></div>
        </div>
        <div className="pet-arm left"><div className="pet-hand"></div></div>
        <div className="pet-arm right"><div className="pet-hand"></div></div>
        <div className="pet-feet">
          <div className="pet-foot left"></div>
          <div className="pet-foot right"></div>
        </div>
      </div>
      <div className="pet-speech">
        <span>Hi~ 点击运行命令吧 ✨</span>
      </div>
    </div>
  );
};

const Sidebar: React.FC<SidebarProps> = ({ visible, onToggle, onRunCommand, onOpenCustom, onOpenBackground, sshSessions = [], hasBgWallpaper }) => {
  const [commands, setCommands] = useState<CommandItem[]>([]);
  const [searchText, setSearchText] = useState('');
  const [assetSearchText, setAssetSearchText] = useState('');
  const [addCommandVisible, setAddCommandVisible] = useState(false);
  const [newCommand, setNewCommand] = useState({ name: '', command: '', description: '' });
  const [fileDrawerOpen, setFileDrawerOpen] = useState(false);
  const [monitorDrawerOpen, setMonitorDrawerOpen] = useState(false);
  const [logDrawerOpen, setLogDrawerOpen] = useState(false);
  const [cronDrawerOpen, setCronDrawerOpen] = useState(false);
  const [snippetDrawerOpen, setSnippetDrawerOpen] = useState(false);
  const [showPet, setShowPet] = useState(() => {
    try { return localStorage.getItem('terminal-manager:show-pet') !== 'false'; } catch { return true; }
  });
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  // 侧边栏拖拽调整宽度
  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startW: sidebarWidth };
    const handleMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const delta = ev.clientX - dragRef.current.startX;
      const newW = Math.max(220, Math.min(420, dragRef.current.startW + delta));
      setSidebarWidth(newW);
    };
    const handleUp = () => {
      dragRef.current = null;
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [sidebarWidth]);

  const togglePet = useCallback(() => {
    setShowPet((prev) => {
      const next = !prev;
      try { localStorage.setItem('terminal-manager:show-pet', String(next)); } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    if (visible) loadCommands();
  }, [visible]);

  const loadCommands = async () => {
    setCommands(listCommands());
  };

  const copyCommand = (cmd: string) => {
    navigator.clipboard.writeText(cmd);
    message.success('已复制到剪贴板');
  };

  const runCommand = (cmd: string) => {
    if (onRunCommand) {
      onRunCommand(cmd);
      message.success({ content: `已发送: ${cmd}`, duration: 2 });
    }
  };

  const addCommand = async () => {
    if (!newCommand.name || !newCommand.command) {
      message.warning('名称和命令不能为空');
      return;
    }
    try {
      saveCommand({
        name: newCommand.name,
        command: newCommand.command,
        description: newCommand.description,
      });
      setNewCommand({ name: '', command: '', description: '' });
      setAddCommandVisible(false);
      await loadCommands();
      message.success('命令已保存');
    } catch (e) {
      message.error('保存失败');
    }
  };

  const deleteCommand = async (id: string) => {
    try {
      removeCommand(id);
      await loadCommands();
      message.success('已删除');
    } catch (e) {
      message.error('删除失败');
    }
  };

  // 打开文件管理器
  const openFileManager = () => {
    setFileDrawerOpen(true);
  };

  const filteredCommands = commands.filter(
    (item) =>
      item.name.toLowerCase().includes(searchText.toLowerCase()) ||
      item.command.toLowerCase().includes(searchText.toLowerCase())
  );

  const groupedAssets = useMemo(() => {
    const keyword = assetSearchText.trim().toLowerCase();
    const filtered = sshSessions.filter((session) => {
      if (!keyword) return true;
      return (
        session.name.toLowerCase().includes(keyword) ||
        session.host.toLowerCase().includes(keyword) ||
        session.username.toLowerCase().includes(keyword)
      );
    });

    return filtered.reduce<Record<string, SSHSession[]>>((groups, session) => {
      const groupName = session.host.startsWith('10.') || session.host.startsWith('192.168.')
        ? '内网环境'
        : session.host.includes('prod') || session.name.toLowerCase().includes('prod')
          ? '生产环境'
          : session.host.includes('test') || session.name.toLowerCase().includes('test')
            ? '测试环境'
            : '默认分组';
      groups[groupName] = [...(groups[groupName] || []), session];
      return groups;
    }, {});
  }, [assetSearchText, sshSessions]);

  const groupedAssetEntries = Object.entries(groupedAssets);

  if (!visible) return null;

  return (
    <>
      <div className="sidebar" style={{ width: sidebarWidth, minWidth: sidebarWidth, ...(hasBgWallpaper ? { background: 'rgba(26, 26, 46, 0.85)', backdropFilter: 'blur(12px)' } : {}) }}>
        <div className="sidebar-top">
          <div className="sidebar-brand">
            <div className="sidebar-brand-mark">
              <ConsoleSqlOutlined />
            </div>
            <div className="sidebar-brand-copy">
              <div className="sidebar-brand-title">Terminal Manager</div>
              <div className="sidebar-brand-subtitle">本地 / SSH 工作台</div>
            </div>
          </div>
        </div>

        <div className="sidebar-middle">
          {/* 运维导航 - 横向图标栏 */}
          <div className="ops-nav-bar">
            <Tooltip title="终端工作台" placement="bottom">
              <button className="ops-nav-icon active" type="button">
                <ConsoleSqlOutlined />
              </button>
            </Tooltip>
            <Tooltip title="文件管理" placement="bottom">
              <button className="ops-nav-icon" type="button" onClick={openFileManager}>
                <FolderOutlined />
              </button>
            </Tooltip>
            <Tooltip title="服务器监控" placement="bottom">
              <button className="ops-nav-icon" type="button" onClick={() => setMonitorDrawerOpen(true)}>
                <DashboardOutlined />
              </button>
            </Tooltip>
            <Tooltip title="日志查看器" placement="bottom">
              <button className="ops-nav-icon" type="button" onClick={() => setLogDrawerOpen(true)}>
                <FileTextOutlined />
              </button>
            </Tooltip>
            <Tooltip title="定时任务" placement="bottom">
              <button className="ops-nav-icon" type="button" onClick={() => setCronDrawerOpen(true)}>
                <ClockCircleOutlined />
              </button>
            </Tooltip>
            <Tooltip title="命令片段" placement="bottom">
              <button className="ops-nav-icon" type="button" onClick={() => setSnippetDrawerOpen(true)}>
                <CodeOutlined />
              </button>
            </Tooltip>
            <Tooltip title="背景图片" placement="bottom">
              <button className="ops-nav-icon" type="button" onClick={() => onOpenBackground?.()}>
                <PictureOutlined />
              </button>
            </Tooltip>
          </div>

          <div className="ops-assets-section">
            <div className="sidebar-section-header">
              <span className="section-title"><CloudOutlined /> 服务器资产</span>
              <span className="section-count">{sshSessions.length}</span>
            </div>
            <Input
              placeholder="搜索资产 / IP / 用户"
              prefix={<SearchOutlined style={{ color: 'var(--color-text-secondary)' }} />}
              value={assetSearchText}
              onChange={(e) => setAssetSearchText(e.target.value)}
              allowClear
              size="small"
              className="asset-search-input"
            />
            {groupedAssetEntries.length > 0 ? (
              <div className="ssh-session-list">
                {groupedAssetEntries.map(([groupName, sessions]) => (
                  <div key={groupName} className="asset-group">
                    <div className="asset-group-header">
                      <span>{groupName}</span>
                      <span>{sessions.length}</span>
                    </div>
                    {sessions.map((session) => (
                      <div key={session.sessionId} className="ssh-session-item">
                        <div className="ssh-session-info">
                          <span className="asset-status-dot" />
                          <div className="asset-copy">
                            <span className="ssh-session-name">{session.name}</span>
                            <span className="asset-host">{session.username}@{session.host}</span>
                          </div>
                        </div>
                        <Tooltip title="浏览远程文件">
                          <Button
                            type="text"
                            size="small"
                            icon={<FolderOutlined />}
                            onClick={openFileManager}
                          />
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <div className="ops-empty-assets">
                <CloudOutlined />
                <span>{sshSessions.length > 0 ? '没有匹配资产' : '暂无 SSH 资产'}</span>
              </div>
            )}
          </div>

          <ThemeSwitcher onOpenCustom={onOpenCustom || (() => {})} />
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-section-header">
            <span className="section-title"><StarOutlined /> 命令收藏</span>
            <span className="section-count">{filteredCommands.length}</span>
          </div>

          <Input
            placeholder="搜索命令..."
            prefix={<SearchOutlined style={{ color: 'var(--color-text-secondary)' }} />}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ marginBottom: 10 }}
            allowClear
            size="small"
          />

          <div className="command-list">
            {filteredCommands.length === 0 ? (
              <Empty description="暂无收藏" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              filteredCommands.map((item) => (
                <div key={item.id} className="command-card">
                  <div className="command-card-header">
                    <div className="command-card-name">{item.name}</div>
                    <div className="command-card-actions">
                      <Tooltip title="运行">
                        <Button type="primary" size="small" icon={<ThunderboltOutlined />} onClick={() => runCommand(item.command)} className="run-btn" />
                      </Tooltip>
                      <Tooltip title="复制">
                        <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => copyCommand(item.command)} />
                      </Tooltip>
                      <Popconfirm title="确定删除？" onConfirm={() => deleteCommand(item.id)}>
                        <Button type="text" size="small" icon={<DeleteOutlined />} danger />
                      </Popconfirm>
                    </div>
                  </div>
                  <div className="command-card-cmd">$ {item.command}</div>
                  {item.description && <div className="command-card-desc">{item.description}</div>}
                </div>
              ))
            )}
          </div>

          {addCommandVisible ? (
            <div className="add-command-form">
              <Input placeholder="名称" value={newCommand.name} onChange={(e) => setNewCommand({ ...newCommand, name: e.target.value })} size="small" />
              <Input placeholder="命令" value={newCommand.command} onChange={(e) => setNewCommand({ ...newCommand, command: e.target.value })} size="small" />
              <Input placeholder="描述（可选）" value={newCommand.description} onChange={(e) => setNewCommand({ ...newCommand, description: e.target.value })} size="small" />
              <div style={{ display: 'flex', gap: 8 }}>
                <Button type="primary" size="small" onClick={addCommand}>保存</Button>
                <Button size="small" onClick={() => setAddCommandVisible(false)}>取消</Button>
              </div>
            </div>
          ) : (
            <Button type="dashed" block size="small" icon={<PlusOutlined />} onClick={() => setAddCommandVisible(true)} style={{ marginTop: 8 }}>
              添加命令
            </Button>
          )}

        </div>

        {/* 宠物区域 */}
        {showPet && (
          <div className="sidebar-pet-area">
            <VirtualPet />
          </div>
        )}

        {/* 底部工具栏 */}
        <div className="sidebar-footer">
          <Tooltip title={showPet ? '隐藏宠物' : '显示宠物'}>
            <button className="sidebar-footer-btn" onClick={togglePet}>
              {showPet ? '🐱' : '😺'}
            </button>
          </Tooltip>
        </div>

        {/* 拖拽调整宽度 */}
        <div className="sidebar-resize-handle" onMouseDown={handleDragStart} />
      </div>

      {/* 服务器监控抽屉 */}
      <Drawer
        title={
          <span>
            <DashboardOutlined style={{ marginRight: 8, color: '#1890ff' }} />
            服务器监控面板
          </span>
        }
        placement="right"
        width="680px"
        open={monitorDrawerOpen}
        onClose={() => setMonitorDrawerOpen(false)}
        className="monitor-drawer"
        styles={{ body: { padding: 0, background: 'var(--color-bg-main, #0f0f23)' } }}
      >
        <MonitorPanel sshSessions={sshSessions} />
      </Drawer>

      {/* 日志查看器抽屉 */}
      <Drawer
        title={
          <span>
            <FileTextOutlined style={{ marginRight: 8, color: '#1890ff' }} />
            日志查看器
          </span>
        }
        placement="right"
        width="90vw"
        open={logDrawerOpen}
        onClose={() => setLogDrawerOpen(false)}
        className="log-drawer"
        styles={{ body: { padding: 0, background: '#0a0a1a', height: 'calc(100vh - 55px)' } }}
      >
        <LogViewer sshSessions={sshSessions} />
      </Drawer>

      {/* 定时任务管理抽屉 */}
      <Drawer
        title={
          <span>
            <ClockCircleOutlined style={{ marginRight: 8, color: '#1890ff' }} />
            定时任务管理
          </span>
        }
        placement="right"
        width="780px"
        open={cronDrawerOpen}
        onClose={() => setCronDrawerOpen(false)}
        className="cron-drawer"
        styles={{ body: { padding: 0, background: 'var(--color-bg-main, #0f0f23)' } }}
      >
        <CronManager sshSessions={sshSessions} />
      </Drawer>

      {/* 命令片段库抽屉 */}
      <Drawer
        title={
          <span>
            <CodeOutlined style={{ marginRight: 8, color: '#1890ff' }} />
            命令片段库
          </span>
        }
        placement="right"
        width="780px"
        open={snippetDrawerOpen}
        onClose={() => setSnippetDrawerOpen(false)}
        className="snippet-drawer"
        styles={{ body: { padding: 0, background: 'var(--color-bg-main, #0f0f23)', height: 'calc(100vh - 55px)' } }}
      >
        <SnippetLibrary
          visible={snippetDrawerOpen}
          onClose={() => setSnippetDrawerOpen(false)}
          onRunCommand={onRunCommand}
        />
      </Drawer>

      {/* 文件管理器抽屉 */}
      <Drawer
        title={
          <span>
            <SwapOutlined style={{ marginRight: 8, color: '#1890ff' }} />
            双面板文件管理器
          </span>
        }
        placement="right"
        width="90vw"
        open={fileDrawerOpen}
        onClose={() => setFileDrawerOpen(false)}
        className="file-drawer"
        styles={{ body: { padding: 0, background: 'var(--color-bg-main, #0f0f23)' } }}
      >
        <FileManager sshSessions={sshSessions} />
      </Drawer>
    </>
  );
};

export default Sidebar;
