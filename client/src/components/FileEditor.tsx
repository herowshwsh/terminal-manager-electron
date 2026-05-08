import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Modal, Button, Tooltip, Spin, message, Space, Tag, Popconfirm } from 'antd';
import {
  SaveOutlined, CloseOutlined, FileOutlined,
  InfoCircleOutlined, ReloadOutlined,
} from '@ant-design/icons';
import axios from 'axios';

// Lazy load Monaco Editor for better initial load performance
const MonacoEditor = lazy(() => import('@monaco-editor/react'));

// ============ Supported file types ============
const EDITABLE_EXTENSIONS = new Set([
  // Code
  'js', 'ts', 'tsx', 'jsx', 'py', 'go', 'java', 'c', 'cpp', 'rs', 'php', 'rb', 'sh', 'bash',
  // Config
  'json', 'yaml', 'yml', 'toml', 'ini', 'env', 'xml',
  // Text
  'txt', 'md', 'log', 'csv',
  // Web
  'html', 'css', 'scss', 'less', 'vue', 'svelte',
]);

const BINARY_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'ico', 'tiff',
  'zip', 'tar', 'gz', 'rar', '7z', 'bz2',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'mp3', 'mp4', 'avi', 'mov', 'mkv', 'wav', 'flac',
  'exe', 'bin', 'so', 'dll', 'dylib',
  'woff', 'woff2', 'ttf', 'eot',
]);

const getFileExtension = (filename: string): string => {
  const parts = filename.split('.');
  return parts.length > 1 ? parts.pop()!.toLowerCase() : '';
};

const getLanguageFromExtension = (ext: string): string => {
  const langMap: Record<string, string> = {
    js: 'javascript', jsx: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    py: 'python', go: 'go', java: 'java',
    c: 'c', cpp: 'cpp', rs: 'rust',
    php: 'php', rb: 'ruby',
    sh: 'shell', bash: 'shell',
    json: 'json', yaml: 'yaml', yml: 'yaml',
    toml: 'toml', ini: 'ini', env: 'plaintext',
    xml: 'xml', txt: 'plaintext', md: 'markdown',
    log: 'plaintext', csv: 'plaintext',
    html: 'html', css: 'css', scss: 'scss', less: 'less',
    vue: 'html', svelte: 'html',
  };
  return langMap[ext] || 'plaintext';
};

const formatSize = (bytes: number): string => {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
};

const formatModTime = (mtime: number): string => {
  const date = new Date(mtime * 1000);
  return date.toLocaleString('zh-CN');
};

// ============ Types ============
export interface FileEditorProps {
  visible: boolean;
  onClose: () => void;
  filePath: string;
  fileName: string;
  /** 'local' or 'remote' */
  fileType: 'local' | 'remote';
  /** SSH session ID for remote files */
  sessionId?: string;
  /** Called after successful save */
  onSaved?: () => void;
}

const FileEditor: React.FC<FileEditorProps> = ({
  visible, onClose, filePath, fileName, fileType, sessionId, onSaved,
}) => {
  const [content, setContent] = useState<string>('');
  const [originalContent, setOriginalContent] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fileInfo, setFileInfo] = useState<{ size: number; mtime: number } | null>(null);
  const [cursorPos, setCursorPos] = useState<{ line: number; column: number }>({ line: 1, column: 1 });
  const [hasChanges, setHasChanges] = useState(false);
  const editorRef = useRef<any>(null);

  const ext = getFileExtension(fileName);
  const language = getLanguageFromExtension(ext);

  // Load file content
  const loadFile = useCallback(async () => {
    setLoading(true);
    try {
      let res;
      if (fileType === 'remote') {
        res = await axios.get('/api/sftp/read-file', {
          params: { sessionId, remotePath: filePath },
        });
      } else {
        res = await axios.get('/api/files/read-file', {
          params: { path: filePath },
        });
      }
      const data = res.data;
      setContent(data.content);
      setOriginalContent(data.content);
      setFileInfo({ size: data.size, mtime: data.mtime });
      setHasChanges(false);
    } catch (e: any) {
      message.error(e.response?.data?.error || '读取文件失败');
      onClose();
    } finally {
      setLoading(false);
    }
  }, [fileType, sessionId, filePath, onClose]);

  useEffect(() => {
    if (visible) {
      loadFile();
    }
  }, [visible, loadFile]);

  // Handle editor mount
  const handleEditorDidMount = (editor: any) => {
    editorRef.current = editor;
    editor.onDidChangeCursorPosition((e: any) => {
      setCursorPos({ line: e.position.lineNumber, column: e.position.column });
    });

    // Register Ctrl+S save shortcut
    editor.addCommand(
      // Monaco KeyMod.CtrlCmd | Monaco.KeyCode.KeyS = 2048 | 49 = 2097
      2097,
      () => { handleSave(); }
    );
  };

  // Save file
  const handleSave = useCallback(async () => {
    if (!hasChanges) return;
    setSaving(true);
    try {
      if (fileType === 'remote') {
        await axios.post('/api/sftp/write-file', {
          sessionId,
          remotePath: filePath,
          content,
        });
      } else {
        await axios.post('/api/files/write-file', {
          path: filePath,
          content,
        });
      }
      setOriginalContent(content);
      setHasChanges(false);
      message.success('保存成功');
      onSaved?.();
    } catch (e: any) {
      message.error(e.response?.data?.error || '保存失败');
    } finally {
      setSaving(false);
    }
  }, [fileType, sessionId, filePath, content, hasChanges, onSaved]);

  // Handle content change
  const handleChange = (value: string | undefined) => {
    const newContent = value || '';
    setContent(newContent);
    setHasChanges(newContent !== originalContent);
  };

  // Close with confirmation if unsaved changes
  const handleClose = () => {
    if (hasChanges) {
      Modal.confirm({
        title: '未保存的更改',
        content: '当前文件有未保存的更改，确定关闭吗？',
        okText: '放弃更改',
        cancelText: '继续编辑',
        onOk: () => {
          setHasChanges(false);
          onClose();
        },
      });
    } else {
      onClose();
    }
  };

  return (
    <Modal
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingRight: 40 }}>
          <FileOutlined />
          <span style={{ fontWeight: 600 }}>{fileName}</span>
          {hasChanges && <Tag color="orange">未保存</Tag>}
          <Tag color={fileType === 'remote' ? 'green' : 'blue'}>
            {fileType === 'remote' ? '远程' : '本地'}
          </Tag>
        </div>
      }
      open={visible}
      onCancel={handleClose}
      width="85vw"
      style={{ top: 20 }}
      styles={{ body: { padding: 0, height: 'calc(85vh - 110px)', display: 'flex', flexDirection: 'column' } }}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {/* Left: file info */}
          <Space size="middle">
            {fileInfo && (
              <>
                <Tooltip title="文件大小">
                  <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    <InfoCircleOutlined style={{ marginRight: 4 }} />
                    {formatSize(fileInfo.size)}
                  </span>
                </Tooltip>
                <Tooltip title="修改时间">
                  <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    {formatModTime(fileInfo.mtime)}
                  </span>
                </Tooltip>
              </>
            )}
          </Space>
          {/* Center: status bar */}
          <Space size="middle">
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              行 {cursorPos.line}, 列 {cursorPos.column}
            </span>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {language}
            </span>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>UTF-8</span>
          </Space>
          {/* Right: action buttons */}
          <Space>
            <Tooltip title="重新加载">
              <Button icon={<ReloadOutlined />} onClick={loadFile} disabled={loading || saving}>
                刷新
              </Button>
            </Tooltip>
            <Popconfirm
              title="确定保存？"
              onConfirm={handleSave}
              okText="保存"
              cancelText="取消"
              disabled={!hasChanges}
            >
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                disabled={!hasChanges}
              >
                保存
              </Button>
            </Popconfirm>
            <Button icon={<CloseOutlined />} onClick={handleClose}>
              关闭
            </Button>
          </Space>
        </div>
      }
      destroyOnClose
    >
      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
          <Spin tip="加载文件中..." />
        </div>
      ) : (
        <Suspense
          fallback={
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
              <Spin tip="编辑器加载中..." />
            </div>
          }
        >
          <MonacoEditor
            height="100%"
            language={language}
            value={content}
            onChange={handleChange}
            onMount={handleEditorDidMount}
            theme="vs-dark"
            options={{
              fontSize: 14,
              fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Consolas', monospace",
              minimap: { enabled: true },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              automaticLayout: true,
              tabSize: 2,
              insertSpaces: true,
              lineNumbers: 'on',
              renderWhitespace: 'selection',
              bracketPairColorization: { enabled: true },
              smoothScrolling: true,
              cursorBlinking: 'smooth',
              cursorSmoothCaretAnimation: 'on',
              padding: { top: 8 },
            }}
          />
        </Suspense>
      )}
    </Modal>
  );
};

// ============ Helper: check if file is editable ============
export const isEditableFile = (filename: string): boolean => {
  const ext = getFileExtension(filename);
  if (BINARY_EXTENSIONS.has(ext)) return false;
  if (EDITABLE_EXTENSIONS.has(ext)) return true;
  // Files with no extension or unknown extension: treat as text
  if (!ext) return true;
  return false;
};

export const isBinaryFile = (filename: string): boolean => {
  return BINARY_EXTENSIONS.has(getFileExtension(filename));
};

export default FileEditor;
