import React, { useState, useEffect, useCallback } from 'react';
import {
  Table, Button, Tag, Space, Modal, Form, Input, Select, message,
  Popconfirm, Tooltip, Divider, Typography, Badge, Switch, Row, Col,
} from 'antd';
import {
  ClockCircleOutlined, PlusOutlined, EditOutlined, DeleteOutlined,
  CheckCircleOutlined, PauseCircleOutlined, ReloadOutlined,
  ThunderboltOutlined, QuestionCircleOutlined,
} from '@ant-design/icons';
import axios from 'axios';
import { CronExpressionParser } from 'cron-parser';

const { Text } = Typography;

interface CronTask {
  id: number;
  expression: string;
  command: string;
  enabled: boolean;
  rawLine: string;
}

interface SSHSession {
  sessionId: string;
  host: string;
  username: string;
  name: string;
}

interface CronManagerProps {
  sshSessions: SSHSession[];
}

// 常用 cron 模板
const CRON_TEMPLATES = [
  { label: '每分钟', expression: '* * * * *' },
  { label: '每小时', expression: '0 * * * *' },
  { label: '每天凌晨', expression: '0 0 * * *' },
  { label: '每周一', expression: '0 0 * * 1' },
  { label: '每月1号', expression: '0 0 1 * *' },
  { label: '每5分钟', expression: '*/5 * * * *' },
  { label: '每30分钟', expression: '*/30 * * * *' },
  { label: '每天8点', expression: '0 8 * * *' },
  { label: '工作日9点', expression: '0 9 * * 1-5' },
];

// 星期映射
const WEEKDAY_OPTIONS = [
  { label: '日', value: '0' },
  { label: '一', value: '1' },
  { label: '二', value: '2' },
  { label: '三', value: '3' },
  { label: '四', value: '4' },
  { label: '五', value: '5' },
  { label: '六', value: '6' },
];

type FieldMode = 'any' | 'every' | 'specific';

interface FieldState {
  mode: FieldMode;
  value: string;
}

// 将 cron 字段解析为 FieldState
function parseCronField(field: string): FieldState {
  if (field === '*') return { mode: 'any', value: '' };
  if (field.startsWith('*/')) return { mode: 'every', value: field.slice(2) };
  return { mode: 'specific', value: field };
}

// 将 FieldState 生成 cron 字段
function buildCronField(state: FieldState): string {
  if (state.mode === 'any') return '*';
  if (state.mode === 'every') return `*/${state.value || '1'}`;
  return state.value || '*';
}

// 计算下次执行时间
function getNextRunTime(expression: string): string {
  try {
    const interval = CronExpressionParser.parse(expression);
    const next = interval.next().toDate();
    return next.toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    return '-';
  }
}

// 生成人类可读的 cron 描述
function describeCron(expression: string): string {
  const parts = expression.split(/\s+/);
  if (parts.length !== 5) return expression;

  const [min, hour, day, month, weekday] = parts;

  const segments: string[] = [];

  if (month !== '*') segments.push(`月份:${month}`);
  if (weekday !== '*') {
    const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
    const days = weekday.split(',').map(d => dayNames[parseInt(d)] || d).join(',');
    segments.push(`周${days}`);
  }
  if (day !== '*') segments.push(`${day}号`);

  if (hour === '*' && min === '*') {
    segments.unshift('每分钟');
  } else if (min === '0' && hour === '*') {
    segments.unshift('每小时整');
  } else if (min === '0' && hour !== '*') {
    segments.unshift(`${hour}点整`);
  } else if (min.startsWith('*/')) {
    segments.unshift(`每${min.slice(2)}分钟`);
  } else if (hour.startsWith('*/')) {
    segments.unshift(`每${hour.slice(2)}小时`);
  } else if (hour !== '*' && min !== '*') {
    segments.unshift(`${hour}:${min.padStart(2, '0')}`);
  }

  return segments.join(' ') || expression;
}

const CronManager: React.FC<CronManagerProps> = ({ sshSessions }) => {
  const [tasks, setTasks] = useState<CronTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedSession, setSelectedSession] = useState<string>('');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<CronTask | null>(null);

  // 可视化编辑状态
  const [minuteField, setMinuteField] = useState<FieldState>({ mode: 'any', value: '' });
  const [hourField, setHourField] = useState<FieldState>({ mode: 'any', value: '' });
  const [dayField, setDayField] = useState<FieldState>({ mode: 'any', value: '' });
  const [monthField, setMonthField] = useState<FieldState>({ mode: 'any', value: '' });
  const [weekdayField, setWeekdayField] = useState<FieldState>({ mode: 'any', value: '' });
  const [commandInput, setCommandInput] = useState('');
  const [cronPreview, setCronPreview] = useState('* * * * *');

  // 自动选择第一个 session
  useEffect(() => {
    if (sshSessions.length > 0 && !selectedSession) {
      setSelectedSession(sshSessions[0].sessionId);
    }
  }, [sshSessions, selectedSession]);

  // 加载任务列表
  const loadTasks = useCallback(async () => {
    if (!selectedSession) return;
    setLoading(true);
    try {
      const res = await axios.get('/api/cron/list', { params: { sessionId: selectedSession } });
      setTasks(res.data.tasks || []);
    } catch (e: any) {
      message.error(e.response?.data?.error || '加载任务失败');
    } finally {
      setLoading(false);
    }
  }, [selectedSession]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // 更新 cron 预览
  useEffect(() => {
    const expr = [
      buildCronField(minuteField),
      buildCronField(hourField),
      buildCronField(dayField),
      buildCronField(monthField),
      buildCronField(weekdayField),
    ].join(' ');
    setCronPreview(expr);
  }, [minuteField, hourField, dayField, monthField, weekdayField]);

  // 重置编辑表单
  const resetForm = () => {
    setMinuteField({ mode: 'any', value: '' });
    setHourField({ mode: 'any', value: '' });
    setDayField({ mode: 'any', value: '' });
    setMonthField({ mode: 'any', value: '' });
    setWeekdayField({ mode: 'any', value: '' });
    setCommandInput('');
    setEditingTask(null);
  };

  // 打开添加弹窗
  const openAddModal = () => {
    resetForm();
    setEditModalOpen(true);
  };

  // 打开编辑弹窗
  const openEditModal = (task: CronTask) => {
    setEditingTask(task);
    const parts = task.expression.split(/\s+/);
    if (parts.length === 5) {
      setMinuteField(parseCronField(parts[0]));
      setHourField(parseCronField(parts[1]));
      setDayField(parseCronField(parts[2]));
      setMonthField(parseCronField(parts[3]));
      setWeekdayField(parts[4] === '*' ? { mode: 'any', value: '' } : { mode: 'specific', value: parts[4] });
    }
    setCommandInput(task.command);
    setEditModalOpen(true);
  };

  // 应用模板
  const applyTemplate = (expression: string) => {
    const parts = expression.split(/\s+/);
    if (parts.length === 5) {
      setMinuteField(parseCronField(parts[0]));
      setHourField(parseCronField(parts[1]));
      setDayField(parseCronField(parts[2]));
      setMonthField(parseCronField(parts[3]));
      setWeekdayField(parts[4] === '*' ? { mode: 'any', value: '' } : { mode: 'specific', value: parts[4] });
    }
  };

  // 保存任务
  const handleSave = async () => {
    if (!selectedSession) {
      message.warning('请先选择 SSH 会话');
      return;
    }
    if (!commandInput.trim()) {
      message.warning('请输入执行命令');
      return;
    }

    // 验证 cron 表达式
    try {
      CronExpressionParser.parse(cronPreview);
    } catch (e: any) {
      message.error(`无效的 cron 表达式: ${e.message}`);
      return;
    }

    try {
      if (editingTask) {
        // 更新
        await axios.post('/api/cron/update', {
          sessionId: selectedSession,
          lineIndex: editingTask.id,
          expression: cronPreview,
          command: commandInput.trim(),
        });
        message.success('任务已更新');
      } else {
        // 添加
        await axios.post('/api/cron/add', {
          sessionId: selectedSession,
          expression: cronPreview,
          command: commandInput.trim(),
        });
        message.success('任务已添加');
      }
      setEditModalOpen(false);
      resetForm();
      loadTasks();
    } catch (e: any) {
      message.error(e.response?.data?.error || '操作失败');
    }
  };

  // 删除任务
  const handleDelete = async (task: CronTask) => {
    try {
      await axios.delete('/api/cron/remove', {
        data: { sessionId: selectedSession, lineIndex: task.id },
      });
      message.success('任务已删除');
      loadTasks();
    } catch (e: any) {
      message.error(e.response?.data?.error || '删除失败');
    }
  };

  // 切换启用/禁用
  const handleToggle = async (task: CronTask) => {
    try {
      await axios.post('/api/cron/toggle', {
        sessionId: selectedSession,
        lineIndex: task.id,
        enabled: !task.enabled,
      });
      message.success(task.enabled ? '任务已禁用' : '任务已启用');
      loadTasks();
    } catch (e: any) {
      message.error(e.response?.data?.error || '操作失败');
    }
  };

  // 统计
  const enabledCount = tasks.filter(t => t.enabled).length;
  const disabledCount = tasks.filter(t => !t.enabled).length;

  // 渲染字段编辑器
  const renderFieldEditor = (
    label: string,
    field: FieldState,
    setField: (s: FieldState) => void,
    min: number,
    max: number,
    hint: string,
  ) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ marginBottom: 4 }}>
        <Text strong style={{ fontSize: 13 }}>{label}</Text>
        <Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>{hint}</Text>
      </div>
      <Space size={4} wrap>
        <Select
          size="small"
          value={field.mode}
          onChange={(mode) => {
            if (mode === 'any') setField({ mode, value: '' });
            else if (mode === 'every') setField({ mode, value: '1' });
            else setField({ mode, value: '' });
          }}
          style={{ width: 90 }}
          options={[
            { value: 'any', label: '每' },
            { value: 'every', label: '每N' },
            { value: 'specific', label: '指定' },
          ]}
        />
        {field.mode === 'every' && (
          <Input
            size="small"
            type="number"
            min={min}
            max={max}
            value={field.value}
            onChange={(e) => setField({ ...field, value: e.target.value })}
            style={{ width: 60 }}
            placeholder="N"
          />
        )}
        {field.mode === 'specific' && (
          <Input
            size="small"
            value={field.value}
            onChange={(e) => setField({ ...field, value: e.target.value })}
            style={{ width: 120 }}
            placeholder={`例如: ${min},${min + 1},${max}`}
          />
        )}
      </Space>
    </div>
  );

  const columns = [
    {
      title: 'Cron 表达式',
      dataIndex: 'expression',
      key: 'expression',
      width: 140,
      render: (expr: string) => (
        <Tooltip title={describeCron(expr)}>
          <code style={{
            background: 'var(--color-bg-elevated, #1a1a2e)',
            padding: '2px 8px',
            borderRadius: 4,
            fontSize: 12,
            color: '#1890ff',
          }}>
            {expr}
          </code>
        </Tooltip>
      ),
    },
    {
      title: '执行命令',
      dataIndex: 'command',
      key: 'command',
      ellipsis: true,
      render: (cmd: string) => (
        <Text code style={{ fontSize: 12, maxWidth: 300 }} ellipsis={{ tooltip: cmd }}>
          {cmd}
        </Text>
      ),
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 80,
      align: 'center' as const,
      render: (enabled: boolean) => (
        enabled
          ? <Tag color="success" icon={<CheckCircleOutlined />}>启用</Tag>
          : <Tag color="default" icon={<PauseCircleOutlined />}>禁用</Tag>
      ),
    },
    {
      title: '下次执行',
      key: 'nextRun',
      width: 170,
      render: (_: any, record: CronTask) => {
        if (!record.enabled) return <Text type="secondary">-</Text>;
        const nextRun = getNextRunTime(record.expression);
        return <Text style={{ fontSize: 12 }}>{nextRun}</Text>;
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 160,
      align: 'center' as const,
      render: (_: any, record: CronTask) => (
        <Space size={4}>
          <Tooltip title="编辑">
            <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEditModal(record)} />
          </Tooltip>
          <Tooltip title={record.enabled ? '禁用' : '启用'}>
            <Switch
              size="small"
              checked={record.enabled}
              onChange={() => handleToggle(record)}
            />
          </Tooltip>
          <Popconfirm
            title="确定删除此定时任务？"
            onConfirm={() => handleDelete(record)}
            okText="删除"
            cancelText="取消"
          >
            <Button type="text" size="small" icon={<DeleteOutlined />} danger />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: 16, height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 顶部：SSH 会话选择 + 操作栏 */}
      <div style={{ marginBottom: 16 }}>
        <Row gutter={12} align="middle">
          <Col flex="auto">
            <Space>
              <Select
                placeholder="选择 SSH 会话"
                value={selectedSession || undefined}
                onChange={setSelectedSession}
                style={{ width: 280 }}
                size="small"
                options={sshSessions.map(s => ({
                  value: s.sessionId,
                  label: `${s.name} (${s.host})`,
                }))}
              />
              <Button
                size="small"
                icon={<ReloadOutlined />}
                onClick={loadTasks}
                loading={loading}
              >
                刷新
              </Button>
            </Space>
          </Col>
          <Col>
            <Button
              type="primary"
              size="small"
              icon={<PlusOutlined />}
              onClick={openAddModal}
              disabled={!selectedSession}
            >
              添加任务
            </Button>
          </Col>
        </Row>
      </div>

      {/* 任务列表 */}
      <div style={{ flex: 1, overflow: 'auto' }}>
        <Table
          dataSource={tasks}
          columns={columns}
          rowKey="id"
          loading={loading}
          size="small"
          pagination={false}
          locale={{ emptyText: selectedSession ? '暂无定时任务' : '请先选择 SSH 会话' }}
        />
      </div>

      {/* 底部统计 */}
      <div style={{
        marginTop: 12,
        padding: '8px 12px',
        background: 'var(--color-bg-elevated, #1a1a2e)',
        borderRadius: 6,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}>
        <Space size={16}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            <ClockCircleOutlined style={{ marginRight: 4 }} />
            共 <Text strong>{tasks.length}</Text> 个任务
          </Text>
          <Badge status="success" text={<Text type="secondary" style={{ fontSize: 12 }}>启用 {enabledCount}</Text>} />
          <Badge status="default" text={<Text type="secondary" style={{ fontSize: 12 }}>禁用 {disabledCount}</Text>} />
        </Space>
      </div>

      {/* 添加/编辑弹窗 */}
      <Modal
        title={
          <span>
            <ClockCircleOutlined style={{ marginRight: 8, color: '#1890ff' }} />
            {editingTask ? '编辑定时任务' : '添加定时任务'}
          </span>
        }
        open={editModalOpen}
        onCancel={() => { setEditModalOpen(false); resetForm(); }}
        onOk={handleSave}
        okText={editingTask ? '更新' : '添加'}
        cancelText="取消"
        width={600}
        destroyOnClose
      >
        {/* 常用模板 */}
        <div style={{ marginBottom: 16 }}>
          <Text strong style={{ fontSize: 13, marginBottom: 8, display: 'block' }}>
            <ThunderboltOutlined style={{ marginRight: 4 }} />
            常用模板
          </Text>
          <Space wrap size={[6, 6]}>
            {CRON_TEMPLATES.map((tpl) => (
              <Button
                key={tpl.expression}
                size="small"
                onClick={() => applyTemplate(tpl.expression)}
              >
                {tpl.label}
                <Text type="secondary" style={{ fontSize: 10, marginLeft: 4 }}>{tpl.expression}</Text>
              </Button>
            ))}
          </Space>
        </div>

        <Divider style={{ margin: '12px 0' }} />

        {/* 可视化编辑器 */}
        <div style={{ marginBottom: 16 }}>
          <Text strong style={{ fontSize: 13, marginBottom: 8, display: 'block' }}>
            <QuestionCircleOutlined style={{ marginRight: 4 }} />
            自定义调度
          </Text>
          {renderFieldEditor('分钟', minuteField, setMinuteField, 0, 59, '0-59')}
          {renderFieldEditor('小时', hourField, setHourField, 0, 23, '0-23')}
          {renderFieldEditor('日期', dayField, setDayField, 1, 31, '1-31')}
          {renderFieldEditor('月份', monthField, setMonthField, 1, 12, '1-12')}

          <div style={{ marginBottom: 12 }}>
            <div style={{ marginBottom: 4 }}>
              <Text strong style={{ fontSize: 13 }}>星期</Text>
              <Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>可多选</Text>
            </div>
            <Select
              mode="multiple"
              size="small"
              value={weekdayField.mode === 'any' ? [] : weekdayField.value.split(',')}
              onChange={(vals) => {
                if (vals.length === 0) {
                  setWeekdayField({ mode: 'any', value: '' });
                } else {
                  setWeekdayField({ mode: 'specific', value: vals.join(',') });
                }
              }}
              style={{ width: '100%' }}
              placeholder="不选 = 每天"
              options={WEEKDAY_OPTIONS}
              optionRender={(option) => (
                <span>周{option.label}</span>
              )}
            />
          </div>
        </div>

        {/* Cron 预览 */}
        <div style={{
          marginBottom: 16,
          padding: '10px 14px',
          background: 'var(--color-bg-elevated, #1a1a2e)',
          borderRadius: 6,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>Cron 表达式：</Text>
            <code style={{ fontSize: 16, fontWeight: 'bold', marginLeft: 8, color: '#1890ff' }}>
              {cronPreview}
            </code>
          </div>
          <Text type="secondary" style={{ fontSize: 11 }}>{describeCron(cronPreview)}</Text>
        </div>

        <Divider style={{ margin: '12px 0' }} />

        {/* 执行命令 */}
        <div>
          <Text strong style={{ fontSize: 13, marginBottom: 8, display: 'block' }}>
            执行命令
          </Text>
          <Input.TextArea
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder="例如: /usr/bin/backup.sh >> /var/log/backup.log 2>&1"
            rows={3}
            style={{ fontFamily: 'monospace' }}
          />
        </div>
      </Modal>
    </div>
  );
};

export default CronManager;
