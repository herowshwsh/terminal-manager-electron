import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Select, Spin, Alert, Progress, Table, Tag, Space, Button, Tooltip } from 'antd';
import {
  CloudOutlined, ReloadOutlined, DashboardOutlined,
  HddOutlined, WifiOutlined, DesktopOutlined,
} from '@ant-design/icons';
import axios from 'axios';

interface SSHSession {
  sessionId: string;
  host: string;
  username: string;
  name: string;
}

interface SystemInfo {
  hostname: string;
  os: string;
  uptime: string;
}

interface CpuInfo {
  usage: number;
}

interface MemoryInfo {
  total: number;
  used: number;
  free: number;
  available: number;
  usagePercent: number;
}

interface DiskPartition {
  filesystem: string;
  size: string;
  used: string;
  available: string;
  usagePercent: number;
  mountpoint: string;
}

interface NetworkInterface {
  rxSpeed: number;
  txSpeed: number;
  rxTotal: number;
  txTotal: number;
}

interface ProcessInfo {
  user: string;
  pid: string;
  cpu: string;
  mem: string;
  vsz: string;
  rss: string;
  stat: string;
  start: string;
  time: string;
  command: string;
}

interface MonitorPanelProps {
  sshSessions: SSHSession[];
}

// 格式化字节为人类可读
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// 格式化速率
function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec === 0) return '0 B/s';
  return formatBytes(bytesPerSec) + '/s';
}

// 获取进度条颜色
function getProgressColor(percent: number): string {
  if (percent < 60) return '#52c41a';
  if (percent < 85) return '#faad14';
  return '#ff4d4f';
}

const MonitorPanel: React.FC<MonitorPanelProps> = ({ sshSessions }) => {
  const [selectedSession, setSelectedSession] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [cpuInfo, setCpuInfo] = useState<CpuInfo | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memoryInfo, setMemoryInfo] = useState<MemoryInfo | null>(null);
  const [diskPartitions, setDiskPartitions] = useState<DiskPartition[]>([]);
  const [networkInterfaces, setNetworkInterfaces] = useState<Record<string, NetworkInterface>>({});
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cpuHistoryRef = useRef<number[]>([]);

  // 采集所有监控数据
  const fetchAllData = useCallback(async (sessionId: string) => {
    try {
      const [sysRes, cpuRes, memRes, diskRes, netRes, procRes] = await Promise.allSettled([
        axios.get(`/api/monitor/system?sessionId=${sessionId}`),
        axios.get(`/api/monitor/cpu?sessionId=${sessionId}`),
        axios.get(`/api/monitor/memory?sessionId=${sessionId}`),
        axios.get(`/api/monitor/disk?sessionId=${sessionId}`),
        axios.get(`/api/monitor/network?sessionId=${sessionId}`),
        axios.get(`/api/monitor/processes?sessionId=${sessionId}`),
      ]);

      if (sysRes.status === 'fulfilled') setSystemInfo(sysRes.value.data);
      if (cpuRes.status === 'fulfilled') {
        const cpu = cpuRes.value.data;
        setCpuInfo(cpu);
        cpuHistoryRef.current = [...cpuHistoryRef.current.slice(-29), cpu.usage];
        setCpuHistory([...cpuHistoryRef.current]);
      }
      if (memRes.status === 'fulfilled') setMemoryInfo(memRes.value.data);
      if (diskRes.status === 'fulfilled') setDiskPartitions(diskRes.value.data.partitions || []);
      if (netRes.status === 'fulfilled') setNetworkInterfaces(netRes.value.data.interfaces || {});
      if (procRes.status === 'fulfilled') setProcesses(procRes.value.data.processes || []);

      // 如果所有请求都失败，显示错误
      const allFailed = [sysRes, cpuRes, memRes, diskRes, netRes, procRes].every(
        r => r.status === 'rejected'
      );
      if (allFailed) {
        setError('无法获取监控数据，请检查 SSH 连接状态');
      } else {
        setError('');
      }
    } catch (e: any) {
      setError(e.message || '数据采集失败');
    }
  }, []);

  // 选择 session 后开始采集
  useEffect(() => {
    if (!selectedSession) {
      setSystemInfo(null);
      setCpuInfo(null);
      setCpuHistory([]);
      cpuHistoryRef.current = [];
      setMemoryInfo(null);
      setDiskPartitions([]);
      setNetworkInterfaces({});
      setProcesses([]);
      setError('');
      return;
    }

    setLoading(true);
    setError('');
    cpuHistoryRef.current = [];
    setCpuHistory([]);

    fetchAllData(selectedSession).finally(() => setLoading(false));
  }, [selectedSession, fetchAllData]);

  // 自动刷新
  useEffect(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (selectedSession && autoRefresh) {
      intervalRef.current = setInterval(() => {
        fetchAllData(selectedSession);
      }, 5000);
    }

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [selectedSession, autoRefresh, fetchAllData]);

  // 默认选中第一个 session
  useEffect(() => {
    if (sshSessions.length > 0 && !selectedSession) {
      setSelectedSession(sshSessions[0].sessionId);
    }
  }, [sshSessions, selectedSession]);

  const handleRefresh = () => {
    if (selectedSession) {
      setLoading(true);
      fetchAllData(selectedSession).finally(() => setLoading(false));
    }
  };

  const renderCpuChart = () => {
    if (cpuHistory.length < 2) return null;
    const width = 280;
    const height = 80;
    const padding = 4;
    const chartW = width - padding * 2;
    const chartH = height - padding * 2;

    const points = cpuHistory.map((val, i) => {
      const x = padding + (i / 29) * chartW;
      const y = padding + chartH - (val / 100) * chartH;
      return `${x},${y}`;
    });

    const pathD = `M ${points.join(' L ')}`;
    const areaD = `${pathD} L ${padding + ((cpuHistory.length - 1) / 29) * chartW},${padding + chartH} L ${padding},${padding + chartH} Z`;

    return (
      <svg width={width} height={height} className="monitor-cpu-chart">
        {/* 网格线 */}
        {[0, 25, 50, 75, 100].map(v => {
          const y = padding + chartH - (v / 100) * chartH;
          return (
            <line key={v} x1={padding} y1={y} x2={padding + chartW} y2={y}
              stroke="rgba(255,255,255,0.06)" strokeWidth={1} />
          );
        })}
        {/* 填充区域 */}
        <path d={areaD} fill="url(#cpuGradient)" opacity={0.3} />
        {/* 折线 */}
        <path d={pathD} fill="none" stroke="var(--color-primary, #6c5ce7)" strokeWidth={2} strokeLinejoin="round" />
        {/* 最新点 */}
        <circle
          cx={padding + ((cpuHistory.length - 1) / 29) * chartW}
          cy={padding + chartH - (cpuHistory[cpuHistory.length - 1] / 100) * chartH}
          r={3} fill="var(--color-primary, #6c5ce7)"
        />
        <defs>
          <linearGradient id="cpuGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-primary, #6c5ce7)" stopOpacity={0.6} />
            <stop offset="100%" stopColor="var(--color-primary, #6c5ce7)" stopOpacity={0} />
          </linearGradient>
        </defs>
      </svg>
    );
  };

  const processColumns = [
    {
      title: 'USER',
      dataIndex: 'user',
      key: 'user',
      width: 80,
      ellipsis: true,
    },
    {
      title: 'PID',
      dataIndex: 'pid',
      key: 'pid',
      width: 60,
    },
    {
      title: 'CPU%',
      dataIndex: 'cpu',
      key: 'cpu',
      width: 60,
      sorter: (a: ProcessInfo, b: ProcessInfo) => parseFloat(a.cpu) - parseFloat(b.cpu),
      render: (val: string) => {
        const num = parseFloat(val);
        return <Tag color={num > 50 ? 'red' : num > 20 ? 'orange' : 'green'}>{val}%</Tag>;
      },
    },
    {
      title: 'MEM%',
      dataIndex: 'mem',
      key: 'mem',
      width: 60,
      sorter: (a: ProcessInfo, b: ProcessInfo) => parseFloat(a.mem) - parseFloat(b.mem),
      render: (val: string) => {
        const num = parseFloat(val);
        return <Tag color={num > 50 ? 'red' : num > 20 ? 'orange' : 'blue'}>{val}%</Tag>;
      },
    },
    {
      title: 'COMMAND',
      dataIndex: 'command',
      key: 'command',
      ellipsis: true,
    },
  ];

  if (sshSessions.length === 0) {
    return (
      <div className="monitor-empty">
        <DashboardOutlined style={{ fontSize: 48, color: 'var(--color-text-secondary)', marginBottom: 16 }} />
        <p style={{ color: 'var(--color-text-secondary)' }}>请先通过 SSH 连接服务器</p>
      </div>
    );
  }

  return (
    <div className="monitor-panel">
      {/* 顶部控制栏 */}
      <div className="monitor-header">
        <Space>
          <Select
            placeholder="选择 SSH 连接"
            value={selectedSession || undefined}
            onChange={setSelectedSession}
            style={{ width: 220 }}
            size="small"
            options={sshSessions.map(s => ({
              label: `${s.name}`,
              value: s.sessionId,
            }))}
          />
          <Tooltip title="手动刷新">
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={handleRefresh}
              loading={loading}
            />
          </Tooltip>
          <Button
            size="small"
            type={autoRefresh ? 'primary' : 'default'}
            onClick={() => setAutoRefresh(!autoRefresh)}
          >
            {autoRefresh ? '自动刷新中' : '自动刷新关'}
          </Button>
        </Space>
      </div>

      {error && (
        <Alert
          message={error}
          type="error"
          showIcon
          closable
          onClose={() => setError('')}
          style={{ margin: '0 16px 12px' }}
        />
      )}

      {loading && !systemInfo ? (
        <div className="monitor-loading">
          <Spin tip="正在采集数据..." />
        </div>
      ) : !selectedSession ? null : (
        <div className="monitor-content">
          {/* 系统信息卡片 */}
          {systemInfo && (
            <div className="monitor-card monitor-system-card">
              <div className="monitor-card-title">
                <DesktopOutlined /> 系统信息
              </div>
              <div className="monitor-system-grid">
                <div className="monitor-system-item">
                  <span className="monitor-label">主机名</span>
                  <span className="monitor-value">{systemInfo.hostname}</span>
                </div>
                <div className="monitor-system-item">
                  <span className="monitor-label">操作系统</span>
                  <span className="monitor-value">{systemInfo.os}</span>
                </div>
                <div className="monitor-system-item monitor-system-uptime">
                  <span className="monitor-label">运行时间</span>
                  <span className="monitor-value">{systemInfo.uptime}</span>
                </div>
              </div>
            </div>
          )}

          {/* CPU 使用率 */}
          {cpuInfo && (
            <div className="monitor-card">
              <div className="monitor-card-title">
                <DashboardOutlined /> CPU 使用率
              </div>
              <div className="monitor-cpu-section">
                <div className="monitor-cpu-number">
                  <span className="monitor-big-number">{cpuInfo.usage.toFixed(1)}</span>
                  <span className="monitor-unit">%</span>
                </div>
                {renderCpuChart()}
              </div>
            </div>
          )}

          {/* 内存使用 */}
          {memoryInfo && (
            <div className="monitor-card">
              <div className="monitor-card-title">
                <HddOutlined /> 内存使用
              </div>
              <div className="monitor-memory-section">
                <Progress
                  percent={memoryInfo.usagePercent}
                  strokeColor={getProgressColor(memoryInfo.usagePercent)}
                  trailColor="rgba(255,255,255,0.06)"
                  format={p => `${p}%`}
                />
                <div className="monitor-memory-details">
                  <span>已用: {memoryInfo.used} MB</span>
                  <span>可用: {memoryInfo.available} MB</span>
                  <span>总计: {memoryInfo.total} MB</span>
                </div>
              </div>
            </div>
          )}

          {/* 磁盘使用 */}
          {diskPartitions.length > 0 && (
            <div className="monitor-card">
              <div className="monitor-card-title">
                <HddOutlined /> 磁盘使用
              </div>
              <div className="monitor-disk-section">
                {diskPartitions.map((p, i) => (
                  <div key={i} className="monitor-disk-item">
                    <div className="monitor-disk-header">
                      <span className="monitor-disk-mount">{p.mountpoint}</span>
                      <span className="monitor-disk-fs">{p.filesystem}</span>
                    </div>
                    <Progress
                      percent={p.usagePercent}
                      strokeColor={getProgressColor(p.usagePercent)}
                      trailColor="rgba(255,255,255,0.06)"
                      size="small"
                      format={pct => `${pct}%`}
                    />
                    <div className="monitor-disk-meta">
                      <span>{p.used} / {p.size}</span>
                      <span>可用: {p.available}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 网络流量 */}
          {Object.keys(networkInterfaces).length > 0 && (
            <div className="monitor-card">
              <div className="monitor-card-title">
                <WifiOutlined /> 网络流量
              </div>
              <div className="monitor-network-section">
                {Object.entries(networkInterfaces).map(([iface, data]) => (
                  <div key={iface} className="monitor-network-item">
                    <div className="monitor-network-iface">{iface}</div>
                    <div className="monitor-network-stats">
                      <div className="monitor-net-stat">
                        <span className="monitor-net-label">↓ 下载</span>
                        <span className="monitor-net-value download">{formatSpeed(data.rxSpeed)}</span>
                      </div>
                      <div className="monitor-net-stat">
                        <span className="monitor-net-label">↑ 上传</span>
                        <span className="monitor-net-value upload">{formatSpeed(data.txSpeed)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 进程列表 */}
          {processes.length > 0 && (
            <div className="monitor-card">
              <div className="monitor-card-title">
                <CloudOutlined /> 进程列表 (Top 10)
              </div>
              <Table
                dataSource={processes.map((p, i) => ({ ...p, key: i }))}
                columns={processColumns}
                size="small"
                pagination={false}
                scroll={{ x: 400 }}
                className="monitor-process-table"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default MonitorPanel;
