import React, { useState, useEffect, useMemo } from 'react';
import {
  Button, Input, Tag, message, Popconfirm, Empty, Tooltip, Drawer,
  Modal, Form, Select, Typography, Upload,
} from 'antd';
import {
  SearchOutlined, PlusOutlined, PlayCircleOutlined, EditOutlined,
  DeleteOutlined, StarOutlined, StarFilled, ImportOutlined, ExportOutlined,
  CodeOutlined,
} from '@ant-design/icons';
import {
  addSnippet,
  importSnippets,
  listSnippets,
  removeSnippet,
  updateSnippet,
  type SnippetItem,
} from '../storage/localData';

const { Text } = Typography;

interface SnippetLibraryProps {
  visible: boolean;
  onClose: () => void;
  onRunCommand?: (cmd: string) => void;
}

const CATEGORIES = ['全部', '系统运维', '网络', 'Docker', 'Git', '数据库', '自定义'];

const CATEGORY_COLORS: Record<string, string> = {
  '系统运维': '#1890ff',
  '网络': '#52c41a',
  'Docker': '#13c2c2',
  'Git': '#fa541c',
  '数据库': '#722ed1',
  '自定义': '#8c8c8c',
};

// 从命令中提取变量 {{xxx}} 或 ${xxx}
function extractVariables(command: string): string[] {
  const vars: string[] = [];
  const doubleBrace = /\{\{([^}]+)\}\}/g;
  let match;
  while ((match = doubleBrace.exec(command)) !== null) {
    if (!vars.includes(match[1])) vars.push(match[1]);
  }
  const dollarBrace = /\$\{([^}]+)\}/g;
  while ((match = dollarBrace.exec(command)) !== null) {
    if (!vars.includes(match[1])) vars.push(match[1]);
  }
  return vars;
}

// 替换变量（安全：只替换已定义的变量，不执行任意代码）
function replaceVariables(command: string, values: Record<string, string>): string {
  let result = command;
  for (const [key, val] of Object.entries(values)) {
    // 转义特殊字符防止注入
    const safeVal = val.replace(/[;&|`$(){}[\]<>!]/g, '');
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), safeVal);
    result = result.replace(new RegExp(`\\$\\{${key}\\}`, 'g'), safeVal);
  }
  return result;
}

// 高亮显示命令中的变量
function highlightCommand(command: string): React.ReactNode {
  const parts = command.split(/(\{\{[^}]+\}\}|\$\{[^}]+\})/g);
  return parts.map((part, i) => {
    if (/^\{\{.+\}\}$/.test(part) || /^\$\{.+\}$/.test(part)) {
      return (
        <span key={i} style={{ color: '#faad14', fontWeight: 600, background: 'rgba(250,173,20,0.15)', padding: '0 2px', borderRadius: 2 }}>
          {part}
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

const SnippetLibrary: React.FC<SnippetLibraryProps> = ({ visible, onClose, onRunCommand }) => {
  const [snippets, setSnippets] = useState<SnippetItem[]>([]);
  const [searchText, setSearchText] = useState('');
  const [activeCategory, setActiveCategory] = useState('全部');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingSnippet, setEditingSnippet] = useState<SnippetItem | null>(null);
  const [variableModalOpen, setVariableModalOpen] = useState(false);
  const [executingSnippet, setExecutingSnippet] = useState<SnippetItem | null>(null);
  const [variableValues, setVariableValues] = useState<Record<string, string>>({});
  const [form] = Form.useForm();

  useEffect(() => {
    if (visible) loadSnippets();
  }, [visible]);

  const loadSnippets = async () => {
    setSnippets(listSnippets());
  };

  const filtered = useMemo(() => {
    let list = snippets;
    if (activeCategory !== '全部') {
      list = list.filter(s => s.category === activeCategory);
    }
    if (searchText) {
      const q = searchText.toLowerCase();
      list = list.filter(s =>
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    }
    return list;
  }, [snippets, activeCategory, searchText]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { '全部': snippets.length };
    for (const s of snippets) {
      counts[s.category] = (counts[s.category] || 0) + 1;
    }
    return counts;
  }, [snippets]);

  const handleExecute = (snippet: SnippetItem) => {
    const vars = extractVariables(snippet.command);
    if (vars.length > 0) {
      setExecutingSnippet(snippet);
      const initial: Record<string, string> = {};
      vars.forEach(v => { initial[v] = ''; });
      setVariableValues(initial);
      setVariableModalOpen(true);
    } else {
      doRun(snippet.command);
    }
  };

  const doRun = (cmd: string) => {
    if (onRunCommand) {
      onRunCommand(cmd);
      message.success({ content: `已发送: ${cmd}`, duration: 2 });
    }
  };

  const handleVariableSubmit = () => {
    if (!executingSnippet) return;
    // 检查所有变量是否已填写
    const vars = extractVariables(executingSnippet.command);
    const missing = vars.filter(v => !variableValues[v]?.trim());
    if (missing.length > 0) {
      message.warning(`请填写变量: ${missing.join(', ')}`);
      return;
    }
    const finalCmd = replaceVariables(executingSnippet.command, variableValues);
    doRun(finalCmd);
    setVariableModalOpen(false);
    setExecutingSnippet(null);
    setVariableValues({});
  };

  const handleToggleFavorite = async (snippet: SnippetItem) => {
    try {
      updateSnippet(snippet.id, { isFavorite: !snippet.isFavorite });
      await loadSnippets();
    } catch (e) {
      message.error('操作失败');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      removeSnippet(id);
      await loadSnippets();
      message.success('已删除');
    } catch (e) {
      message.error('删除失败');
    }
  };

  const openAddModal = () => {
    setEditingSnippet(null);
    form.resetFields();
    form.setFieldsValue({ category: '自定义' });
    setEditModalOpen(true);
  };

  const openEditModal = (snippet: SnippetItem) => {
    setEditingSnippet(snippet);
    form.setFieldsValue(snippet);
    setEditModalOpen(true);
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      if (editingSnippet) {
        updateSnippet(editingSnippet.id, values);
        message.success('已更新');
      } else {
        addSnippet(values);
        message.success('已添加');
      }
      setEditModalOpen(false);
      await loadSnippets();
    } catch (e) {
      // validation error or network error
    }
  };

  const handleExport = () => {
    const data = JSON.stringify(snippets, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'snippets-export.json';
    a.click();
    URL.revokeObjectURL(url);
    message.success('导出成功');
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const snippetList = Array.isArray(data) ? data : data.snippets || [];
      if (snippetList.length === 0) {
        message.warning('文件中没有片段数据');
        return;
      }
      importSnippets(snippetList);
      message.success(`成功导入 ${snippetList.length} 个片段`);
      await loadSnippets();
    } catch (e) {
      message.error('导入失败，请检查文件格式');
    }
  };

  return (
    <>
      <div style={{ display: 'flex', height: '100%', background: 'var(--color-bg-main, #0f0f23)' }}>
        {/* 左侧分类列表 */}
        <div style={{
          width: 140,
          borderRight: '1px solid var(--color-border, #303050)',
          padding: '12px 0',
          flexShrink: 0,
          overflowY: 'auto',
        }}>
          {CATEGORIES.map(cat => (
            <div
              key={cat}
              onClick={() => setActiveCategory(cat)}
              style={{
                padding: '8px 16px',
                cursor: 'pointer',
                color: activeCategory === cat ? 'var(--color-primary, #1890ff)' : 'var(--color-text-primary, #e0e0e0)',
                background: activeCategory === cat ? 'rgba(24,144,255,0.1)' : 'transparent',
                borderLeft: activeCategory === cat ? '3px solid var(--color-primary, #1890ff)' : '3px solid transparent',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 13,
                transition: 'all 0.2s',
              }}
            >
              <span>{cat}</span>
              <span style={{ fontSize: 11, opacity: 0.5 }}>{categoryCounts[cat] || 0}</span>
            </div>
          ))}
        </div>

        {/* 右侧内容 */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {/* 顶部工具栏 */}
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border, #303050)', display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
            <Input
              placeholder="搜索命令片段..."
              prefix={<SearchOutlined style={{ color: 'var(--color-text-secondary, #888)' }} />}
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              allowClear
              style={{ flex: 1 }}
            />
            <Tooltip title="添加片段">
              <Button type="primary" icon={<PlusOutlined />} onClick={openAddModal}>添加</Button>
            </Tooltip>
            <Tooltip title="导入">
              <Upload
                showUploadList={false}
                accept=".json"
                beforeUpload={(file) => { handleImport(file); return false; }}
              >
                <Button icon={<ImportOutlined />} />
              </Upload>
            </Tooltip>
            <Tooltip title="导出">
              <Button icon={<ExportOutlined />} onClick={handleExport} />
            </Tooltip>
          </div>

          {/* 片段卡片列表 */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
            {filtered.length === 0 ? (
              <Empty description="暂无命令片段" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filtered.map(snippet => (
                  <div
                    key={snippet.id}
                    style={{
                      background: 'var(--color-bg-card, #1a1a2e)',
                      border: '1px solid var(--color-border, #303050)',
                      borderRadius: 8,
                      padding: '12px 14px',
                      transition: 'border-color 0.2s',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--color-primary, #1890ff)')}
                    onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--color-border, #303050)')}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                          <Text strong style={{ color: 'var(--color-text-primary, #e0e0e0)', fontSize: 14 }}>
                            {snippet.name}
                          </Text>
                          <Tag color={CATEGORY_COLORS[snippet.category] || '#8c8c8c'} style={{ margin: 0, fontSize: 11 }}>
                            {snippet.category}
                          </Tag>
                          {snippet.isPreset && <Tag color="gold" style={{ margin: 0, fontSize: 11 }}>预设</Tag>}
                        </div>
                        <div style={{
                          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                          fontSize: 12,
                          color: 'var(--color-text-secondary, #aaa)',
                          background: 'rgba(0,0,0,0.2)',
                          padding: '4px 8px',
                          borderRadius: 4,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}>
                          <span style={{ color: '#666', marginRight: 4 }}>$</span>
                          {highlightCommand(snippet.command)}
                        </div>
                        {snippet.description && (
                          <div style={{ fontSize: 12, color: 'var(--color-text-secondary, #888)', marginTop: 4 }}>
                            {snippet.description}
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: 4, marginLeft: 8, flexShrink: 0 }}>
                        <Tooltip title="执行">
                          <Button
                            type="primary"
                            size="small"
                            icon={<PlayCircleOutlined />}
                            onClick={() => handleExecute(snippet)}
                          />
                        </Tooltip>
                        <Tooltip title={snippet.isFavorite ? '取消收藏' : '收藏'}>
                          <Button
                            type="text"
                            size="small"
                            icon={snippet.isFavorite ? <StarFilled style={{ color: '#faad14' }} /> : <StarOutlined />}
                            onClick={() => handleToggleFavorite(snippet)}
                          />
                        </Tooltip>
                        <Tooltip title="编辑">
                          <Button
                            type="text"
                            size="small"
                            icon={<EditOutlined />}
                            onClick={() => openEditModal(snippet)}
                          />
                        </Tooltip>
                        <Popconfirm title="确定删除？" onConfirm={() => handleDelete(snippet.id)}>
                          <Button type="text" size="small" icon={<DeleteOutlined />} danger />
                        </Popconfirm>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 添加/编辑弹窗 */}
      <Modal
        title={editingSnippet ? '编辑片段' : '添加片段'}
        open={editModalOpen}
        onOk={handleSave}
        onCancel={() => setEditModalOpen(false)}
        width={520}
        destroyOnClose
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="如：查看进程" />
          </Form.Item>
          <Form.Item name="command" label="命令" rules={[{ required: true, message: '请输入命令' }]}>
            <Input.TextArea
              placeholder="如：ps aux | grep {{进程名}}"
              autoSize={{ minRows: 2, maxRows: 6 }}
              style={{ fontFamily: 'monospace' }}
            />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input placeholder="命令用途说明" />
          </Form.Item>
          <Form.Item name="category" label="分类" initialValue="自定义">
            <Select options={CATEGORIES.filter(c => c !== '全部').map(c => ({ label: c, value: c }))} />
          </Form.Item>
          <div style={{ fontSize: 12, color: '#888' }}>
            💡 变量占位符：<code style={{ background: 'rgba(250,173,20,0.15)', padding: '1px 4px', borderRadius: 2 }}>{'{{变量名}}'}</code> 或 <code style={{ background: 'rgba(250,173,20,0.15)', padding: '1px 4px', borderRadius: 2 }}>{'${变量名}'}</code>，执行前会弹出填写表单
          </div>
        </Form>
      </Modal>

      {/* 变量填写弹窗 */}
      <Modal
        title={
          <span>
            <CodeOutlined style={{ marginRight: 8 }} />
            填写变量 — {executingSnippet?.name}
          </span>
        }
        open={variableModalOpen}
        onOk={handleVariableSubmit}
        onCancel={() => { setVariableModalOpen(false); setExecutingSnippet(null); }}
        okText="执行"
        cancelText="取消"
        width={440}
      >
        {executingSnippet && (
          <div style={{ marginTop: 16 }}>
            <div style={{
              fontFamily: 'monospace',
              fontSize: 12,
              background: 'rgba(0,0,0,0.2)',
              padding: '8px 12px',
              borderRadius: 6,
              marginBottom: 16,
              color: '#aaa',
              wordBreak: 'break-all',
            }}>
              {highlightCommand(executingSnippet.command)}
            </div>
            {extractVariables(executingSnippet.command).map(varName => (
              <div key={varName} style={{ marginBottom: 12 }}>
                <Text style={{ display: 'block', marginBottom: 4, color: '#e0e0e0' }}>{varName}</Text>
                <Input
                  placeholder={`请输入 ${varName}`}
                  value={variableValues[varName] || ''}
                  onChange={e => setVariableValues(prev => ({ ...prev, [varName]: e.target.value }))}
                  onPressEnter={handleVariableSubmit}
                />
              </div>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
};

export default SnippetLibrary;
