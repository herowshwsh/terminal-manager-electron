import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Button, message, Tooltip, Input, Modal, Empty, Spin, Select, Progress,
} from 'antd';
import {
  FolderOutlined, FileOutlined, ArrowUpOutlined, ReloadOutlined,
  DeleteOutlined, FolderAddOutlined, DownloadOutlined, CopyOutlined,
  UploadOutlined, HomeOutlined, SwapOutlined, EditOutlined,
  CloudOutlined, LaptopOutlined, StopOutlined,
  FileZipOutlined, FileImageOutlined, FileTextOutlined,
  FilePdfOutlined, CodeOutlined, DatabaseOutlined,
} from '@ant-design/icons';
import axios from 'axios';
import FileEditor, { isBinaryFile } from './FileEditor';

// ============ Types ============
interface FileItem {
  filename: string;
  isDir: boolean;
  isLink?: boolean;
  attrs: {
    size: number;
    mode?: number;
    mtime: number;
  };
}

interface SSHSession {
  sessionId: string;
  host: string;
  username: string;
  name: string;
}

interface TransferTask {
  id: string;
  direction: 'local-to-remote' | 'remote-to-local';
  status: 'running' | 'completed' | 'failed' | 'canceled';
  totalItems: number;
  completedItems: number;
  totalFiles: number;
  completedFiles: number;
  totalBytes: number;
  transferredBytes: number;
  percent: number;
  currentItem: string;
  currentStep: string;
  error: string;
  cancelRequested: boolean;
}

interface FileManagerProps {
  sshSessions: SSHSession[];
}

interface FileClipboard {
  action: 'copy' | 'cut';
  type: 'local' | 'remote';
  path: string;
  name: string;
  isDir: boolean;
}

interface FileInfo {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  mode?: number;
  mtime: number;
  atime?: number;
  ctime?: number;
}

// ============ Helpers ============
const formatSize = (bytes: number) => {
  if (bytes === 0) return '-';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
};

const formatDate = (timestamp: number) => {
  const date = new Date(timestamp * 1000);
  const pad = (value: number) => value.toString().padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-') + ' ' + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join(':');
};

const getFileIcon = (file: FileItem) => {
  if (file.isDir) return <FolderOutlined style={{ color: '#faad14' }} />;
  const ext = file.filename.split('.').pop()?.toLowerCase() || '';
  const codeExts = ['js', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php', 'sh', 'bash', 'vue', 'svelte'];
  const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'ico'];
  const docExts = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'md', 'txt'];
  const zipExts = ['zip', 'tar', 'gz', 'rar', '7z', 'bz2'];
  const dataExts = ['json', 'csv', 'xml', 'yaml', 'yml', 'sql'];

  if (codeExts.includes(ext)) return <CodeOutlined style={{ color: '#52c41a' }} />;
  if (imgExts.includes(ext)) return <FileImageOutlined style={{ color: '#eb2f96' }} />;
  if (ext === 'pdf') return <FilePdfOutlined style={{ color: '#ff4d4f' }} />;
  if (docExts.includes(ext)) return <FileTextOutlined style={{ color: '#1890ff' }} />;
  if (zipExts.includes(ext)) return <FileZipOutlined style={{ color: '#faad14' }} />;
  if (dataExts.includes(ext)) return <DatabaseOutlined style={{ color: '#722ed1' }} />;
  return <FileOutlined style={{ color: 'var(--color-text-secondary)' }} />;
};

// ============ FilePanel Component ============
interface EditorState {
  visible: boolean;
  filePath: string;
  fileName: string;
  fileType: 'local' | 'remote';
  sessionId?: string;
}

interface FilePanelProps {
  title: string;
  icon: React.ReactNode;
  type: 'local' | 'remote';
  sessionId?: string;
  sshSessions: SSHSession[];
  onSessionChange?: (sessionId: string) => void;
  selectedFiles: string[];
  onSelectionChange: (files: string[]) => void;
  onPathChange?: (path: string) => void;
  currentPath?: string;
  externalPath?: string; // used for sync from other panel
  refreshTrigger?: number;
  onOpenEditor?: (state: EditorState) => void;
  onUploadToRemote?: (localPath: string) => void;
  onDownloadToLocal?: (remotePath: string) => void;
  clipboard?: FileClipboard | null;
  onClipboardChange?: (clipboard: FileClipboard | null) => void;
}

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  file: FileItem | null;
}

interface ContextMenuAction {
  key: string;
  icon?: React.ReactNode;
  label?: string;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
}

const FilePanel: React.FC<FilePanelProps> = ({
  title, icon, type, sessionId, sshSessions, onSessionChange,
  selectedFiles, onSelectionChange, onPathChange, externalPath, refreshTrigger, onOpenEditor,
  onUploadToRemote, onDownloadToLocal, clipboard, onClipboardChange,
}) => {
  const [currentPath, setCurrentPath] = useState('/');
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [inputPath, setInputPath] = useState('');
  const [mkdirModalOpen, setMkdirModalOpen] = useState(false);
  const [newDirName, setNewDirName] = useState('');
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<FileItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [newFileModalOpen, setNewFileModalOpen] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({ open: false, x: 0, y: 0, file: null });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isRemote = type === 'remote';

  const loadDirectory = useCallback(async (path: string) => {
    setLoading(true);
    try {
      if (isRemote) {
        if (!sessionId) { setFiles([]); setLoading(false); return; }
        const res = await axios.get('/api/sftp/list', { params: { sessionId, remotePath: path } });
        setFiles(res.data.files || []);
        setCurrentPath(res.data.path || path);
      } else {
        const res = await axios.get('/api/files/list', { params: { path } });
        setFiles(res.data.files || []);
        setCurrentPath(res.data.path || path);
      }
    } catch (e: any) {
      message.error(e.response?.data?.error || '加载目录失败');
    } finally {
      setLoading(false);
    }
  }, [isRemote, sessionId]);

  // Initial load
  useEffect(() => {
    const init = async () => {
      try {
        if (isRemote) {
          if (!sessionId) return;
          const res = await axios.get('/api/sftp/pwd', { params: { sessionId } });
          loadDirectory(res.data.path);
        } else {
          const res = await axios.get('/api/files/pwd');
          loadDirectory(res.data.path);
        }
      } catch {
        loadDirectory('/');
      }
    };
    init();
  }, [type, sessionId]);

  // Refresh trigger
  useEffect(() => {
    if (refreshTrigger && refreshTrigger > 0) {
      loadDirectory(currentPath);
    }
  }, [refreshTrigger]);

  // External path navigation
  useEffect(() => {
    if (externalPath) {
      loadDirectory(externalPath);
    }
  }, [externalPath]);

  // Sync inputPath
  useEffect(() => { setInputPath(currentPath); }, [currentPath]);

  const navigateTo = useCallback((dirName: string) => {
    let newPath: string;
    if (dirName === '..') {
      const parts = currentPath.split('/').filter(Boolean);
      parts.pop();
      newPath = '/' + parts.join('/') || '/';
    } else if (dirName === '.') {
      newPath = currentPath;
    } else if (dirName.startsWith('/')) {
      newPath = dirName;
    } else {
      newPath = currentPath === '/' ? `/${dirName}` : `${currentPath}/${dirName}`;
    }
    onSelectionChange([]);
    loadDirectory(newPath);
  }, [currentPath, loadDirectory]);

  const handlePathSubmit = () => {
    if (inputPath.trim()) {
      onSelectionChange([]);
      loadDirectory(inputPath.trim());
    }
  };

  const refresh = useCallback(() => loadDirectory(currentPath), [currentPath, loadDirectory]);

  // Expose currentPath
  useEffect(() => { onPathChange?.(currentPath); }, [currentPath]);

  useEffect(() => {
    if (!contextMenu.open) return;

    const close = () => setContextMenu(prev => ({ ...prev, open: false }));
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };

    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu.open]);

  const getFilePath = useCallback((file: FileItem) => (
    currentPath === '/' ? `/${file.filename}` : `${currentPath}/${file.filename}`
  ), [currentPath]);

  const openFileItem = useCallback((file: FileItem) => {
    if (file.isDir) {
      navigateTo(file.filename);
      return;
    }

    if (isBinaryFile(file.filename)) {
      message.warning('该文件类型不支持编辑（二进制文件）');
      return;
    }

    onOpenEditor?.({
      visible: true,
      filePath: getFilePath(file),
      fileName: file.filename,
      fileType: type,
      sessionId,
    });
  }, [getFilePath, navigateTo, onOpenEditor, sessionId, type]);

  const handleDelete = (file: FileItem) => {
    if (isRemote && !sessionId) return;
    const filePath = currentPath === '/' ? `/${file.filename}` : `${currentPath}/${file.filename}`;
    const scope = isRemote ? '远程' : '本地';

    Modal.confirm({
      className: 'fm-delete-confirm-modal',
      icon: null,
      title: (
        <div className="fm-delete-confirm-title">
          <span className="fm-delete-confirm-icon"><DeleteOutlined /></span>
          <span>删除{scope}项目</span>
        </div>
      ),
      content: (
        <div className="fm-delete-confirm-content">
          <div className="fm-delete-confirm-name">{file.filename}</div>
          <div className="fm-delete-confirm-path">{filePath}</div>
          <div className="fm-delete-confirm-warning">
            {file.isDir ? '文件夹会连同其中的所有内容一起删除。' : '该文件删除后将无法在此处恢复。'}
          </div>
        </div>
      ),
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          if (isRemote) {
            await axios.delete('/api/sftp/delete', {
              params: { sessionId, remotePath: filePath, isDir: file.isDir },
            });
          } else {
            await axios.delete('/api/files/delete', { params: { path: filePath } });
          }
          message.success(`已删除: ${file.filename}`);
          onSelectionChange([]);
          refresh();
        } catch (e: any) {
          message.error(e.response?.data?.error || '删除失败');
        }
      },
    });
  };

  // Mkdir
  const handleMkdir = async () => {
    if (!newDirName.trim()) { message.warning('请输入文件夹名称'); return; }
    const dirPath = currentPath === '/' ? `/${newDirName}` : `${currentPath}/${newDirName}`;
    try {
      if (isRemote) {
        await axios.post('/api/sftp/mkdir', { sessionId, remotePath: dirPath });
      } else {
        await axios.post('/api/files/mkdir', { path: dirPath });
      }
      message.success(`已创建: ${newDirName}`);
      setMkdirModalOpen(false);
      setNewDirName('');
      refresh();
    } catch (e: any) {
      message.error(e.response?.data?.error || '创建失败');
    }
  };

  // Rename
  const handleRename = async () => {
    if (!renameTarget || !renameValue.trim()) { message.warning('请输入新名称'); return; }
    const oldPath = currentPath === '/' ? `/${renameTarget.filename}` : `${currentPath}/${renameTarget.filename}`;
    try {
      if (isRemote) {
        await axios.post('/api/sftp/rename', { sessionId, oldPath, newName: renameValue.trim() });
      } else {
        await axios.post('/api/files/rename', { oldPath, newName: renameValue.trim() });
      }
      message.success(`已重命名: ${renameTarget.filename} → ${renameValue.trim()}`);
      setRenameModalOpen(false);
      setRenameTarget(null);
      setRenameValue('');
      refresh();
    } catch (e: any) {
      message.error(e.response?.data?.error || '重命名失败');
    }
  };

  // Upload (from browser to current panel)
  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (isRemote) {
        formData.append('sessionId', sessionId || '');
        formData.append('remotePath', currentPath === '/' ? `/${file.name}` : `${currentPath}/${file.name}`);
        await axios.post('/api/sftp/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        formData.append('path', currentPath);
        await axios.post('/api/files/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      message.success(`已上传: ${file.name}`);
      refresh();
    } catch (err: any) {
      message.error(err.response?.data?.error || '上传失败');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Download
  const handleDownload = (file: FileItem) => {
    const filePath = getFilePath(file);
    const url = isRemote
      ? `/api/sftp/download?sessionId=${encodeURIComponent(sessionId || '')}&remotePath=${encodeURIComponent(filePath)}`
      : `/api/files/download?path=${encodeURIComponent(filePath)}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleCopyPath = async (file?: FileItem | null) => {
    const value = file ? getFilePath(file) : currentPath;
    try {
      await navigator.clipboard.writeText(value);
      message.success('路径已复制');
    } catch {
      message.error('复制失败');
    }
  };

  const handleCreateFile = async () => {
    if (!newFileName.trim()) { message.warning('请输入文件名'); return; }
    const filePath = currentPath === '/' ? `/${newFileName.trim()}` : `${currentPath}/${newFileName.trim()}`;

    try {
      if (isRemote) {
        await axios.post('/api/sftp/create-file', { sessionId, remotePath: filePath });
      } else {
        await axios.post('/api/files/create-file', { path: filePath });
      }
      message.success(`已创建: ${newFileName.trim()}`);
      setNewFileModalOpen(false);
      setNewFileName('');
      refresh();
    } catch (e: any) {
      message.error(e.response?.data?.error || '创建文件失败');
    }
  };

  const handleClipboardSet = (file: FileItem, action: 'copy' | 'cut') => {
    onClipboardChange?.({ action, type, path: getFilePath(file), name: file.filename, isDir: file.isDir });
    message.success(action === 'copy' ? '已复制到剪贴板' : '已剪切到剪贴板');
  };

  const handlePaste = async () => {
    if (!clipboard) return;

    try {
      if (clipboard.type === type) {
        if (isRemote) {
          await axios.post(clipboard.action === 'copy' ? '/api/sftp/copy' : '/api/sftp/move', {
            sessionId,
            sourcePath: clipboard.path,
            targetDir: currentPath,
          });
        } else {
          await axios.post(clipboard.action === 'copy' ? '/api/files/copy' : '/api/files/move', {
            sourcePath: clipboard.path,
            targetDir: currentPath,
          });
        }
        if (clipboard.action === 'cut') onClipboardChange?.(null);
        message.success(clipboard.action === 'copy' ? '粘贴完成' : '移动完成');
        refresh();
        return;
      }

      if (clipboard.type === 'local' && isRemote) {
        onUploadToRemote?.(clipboard.path);
        if (clipboard.action === 'cut') message.warning('跨端剪切不会自动删除源文件，请确认传输完成后手动删除');
      } else if (clipboard.type === 'remote' && !isRemote) {
        onDownloadToLocal?.(clipboard.path);
        if (clipboard.action === 'cut') message.warning('跨端剪切不会自动删除源文件，请确认传输完成后手动删除');
      }
    } catch (e: any) {
      message.error(e.response?.data?.error || '粘贴失败');
    }
  };

  const handleShowInfo = async (file: FileItem) => {
    const filePath = getFilePath(file);
    try {
      const res = isRemote
        ? await axios.get('/api/sftp/info', { params: { sessionId, remotePath: filePath } })
        : await axios.get('/api/files/info', { params: { path: filePath } });
      setFileInfo(res.data);
      setInfoModalOpen(true);
    } catch (e: any) {
      message.error(e.response?.data?.error || '获取文件信息失败');
    }
  };

  // Select file
  const toggleSelect = (filename: string, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      onSelectionChange(
        selectedFiles.includes(filename)
          ? selectedFiles.filter(f => f !== filename)
          : [...selectedFiles, filename]
      );
    } else {
      onSelectionChange(selectedFiles.includes(filename) && selectedFiles.length === 1 ? [] : [filename]);
    }
  };

  const openContextMenu = (e: React.MouseEvent, file: FileItem | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (file && !selectedFiles.includes(file.filename)) {
      onSelectionChange([file.filename]);
    }
    setContextMenu({ open: true, x: e.clientX, y: e.clientY, file });
  };

  const contextMenuItems: ContextMenuAction[] = contextMenu.file ? [
    {
      key: 'open',
      icon: contextMenu.file.isDir ? <FolderOutlined /> : <EditOutlined />,
      label: contextMenu.file.isDir ? '进入文件夹' : '打开编辑',
      disabled: !contextMenu.file.isDir && isBinaryFile(contextMenu.file.filename),
    },
    ...(isRemote ? [{
      key: 'download-to-local',
      icon: <DownloadOutlined />,
      label: '下载到本地',
      disabled: !onDownloadToLocal,
    }] : [{
      key: 'upload-to-remote',
      icon: <UploadOutlined />,
      label: '上传到服务器',
      disabled: !onUploadToRemote,
    }]),
    { key: 'divider-1', divider: true },
    { key: 'copy', icon: <CopyOutlined />, label: '复制' },
    { key: 'cut', icon: <SwapOutlined />, label: '剪切' },
    { key: 'divider-clipboard', divider: true },
    { key: 'rename', icon: <EditOutlined />, label: '重命名' },
    { key: 'copy-path', icon: <CopyOutlined />, label: '复制路径' },
    { key: 'info', icon: <FileTextOutlined />, label: '查看文件信息' },
    { key: 'divider-2', divider: true },
    { key: 'delete', icon: <DeleteOutlined />, label: '删除', danger: true },
  ] : [
    { key: 'parent', icon: <ArrowUpOutlined />, label: '返回上一级', disabled: currentPath === '/' },
    { key: 'home', icon: <HomeOutlined />, label: '回到 Home' },
    { key: 'refresh', icon: <ReloadOutlined />, label: '刷新' },
    { key: 'divider-1', divider: true },
    { key: 'upload', icon: <UploadOutlined />, label: '上传文件', disabled: isRemote && !sessionId },
    { key: 'new-file', icon: <FileTextOutlined />, label: '新建文件', disabled: isRemote && !sessionId },
    { key: 'mkdir', icon: <FolderAddOutlined />, label: '新建文件夹', disabled: isRemote && !sessionId },
    { key: 'divider-2', divider: true },
    { key: 'paste', icon: <CopyOutlined />, label: '粘贴', disabled: !clipboard || (isRemote && !sessionId) },
    { key: 'select-all', icon: <FileOutlined />, label: '全选当前目录', disabled: files.length === 0 },
    { key: 'clear-selection', icon: <SwapOutlined />, label: '清空选择', disabled: selectedFiles.length === 0 },
    { key: 'copy-path', icon: <CopyOutlined />, label: '复制当前路径' },
  ];

  const handleContextMenuClick = (key: string) => {
    const file = contextMenu.file;
    setContextMenu(prev => ({ ...prev, open: false }));

    switch (key) {
      case 'open':
        if (file) openFileItem(file);
        break;
      case 'upload-to-remote':
        if (file) onUploadToRemote?.(getFilePath(file));
        break;
      case 'download-to-local':
        if (file) onDownloadToLocal?.(getFilePath(file));
        break;
      case 'copy':
        if (file) handleClipboardSet(file, 'copy');
        break;
      case 'cut':
        if (file) handleClipboardSet(file, 'cut');
        break;
      case 'rename':
        if (file) {
          setRenameTarget(file);
          setRenameValue(file.filename);
          setRenameModalOpen(true);
        }
        break;
      case 'delete':
        if (file) handleDelete(file);
        break;
      case 'info':
        if (file) handleShowInfo(file);
        break;
      case 'parent':
        navigateTo('..');
        break;
      case 'home':
        onSelectionChange([]);
        loadDirectory(isRemote ? '.' : '/');
        break;
      case 'refresh':
        refresh();
        break;
      case 'upload':
        fileInputRef.current?.click();
        break;
      case 'new-file':
        setNewFileModalOpen(true);
        break;
      case 'mkdir':
        setMkdirModalOpen(true);
        break;
      case 'paste':
        handlePaste();
        break;
      case 'select-all':
        onSelectionChange(files.map(f => f.filename));
        break;
      case 'clear-selection':
        onSelectionChange([]);
        break;
      case 'copy-path':
        handleCopyPath(file);
        break;
      default:
        break;
    }
  };

  // Path segments
  const pathSegments = (currentPath || '/').split('/').filter(Boolean);

  return (
    <div className="fm-panel">
      {/* Header */}
      <div className="fm-panel-header">
        <div className="fm-panel-title">
          {icon}
          <span>{title}</span>
          {isRemote && sshSessions.length > 0 && (
            <Select
              size="small"
              placeholder="选择 SSH 连接"
              value={sessionId}
              onChange={onSessionChange}
              style={{ width: 160, marginLeft: 8 }}
              options={sshSessions.map(s => ({ label: s.name, value: s.sessionId }))}
            />
          )}
        </div>
      </div>

      {/* Path input */}
      <div className="fm-path-bar">
        <Tooltip title="返回上级">
          <Button size="small" icon={<ArrowUpOutlined />} onClick={() => navigateTo('..')} disabled={currentPath === '/'} />
        </Tooltip>
        <Input
          size="small"
          value={inputPath}
          onChange={(e) => setInputPath(e.target.value)}
          onPressEnter={handlePathSubmit}
          onBlur={handlePathSubmit}
          className="fm-path-input"
          placeholder="输入路径..."
        />
        <Tooltip title="Home">
          <Button size="small" icon={<HomeOutlined />} onClick={() => { onSelectionChange([]); loadDirectory(isRemote ? '.' : '/'); }} />
        </Tooltip>
        <Tooltip title="刷新">
          <Button size="small" icon={<ReloadOutlined />} onClick={refresh} loading={loading} />
        </Tooltip>
      </div>

      {/* Breadcrumb */}
      <div className="fm-breadcrumb">
        <span className="fm-breadcrumb-item" onClick={() => { onSelectionChange([]); loadDirectory('/'); }}>/</span>
        {pathSegments.map((seg, i) => {
          const segPath = '/' + pathSegments.slice(0, i + 1).join('/');
          return (
            <span key={i}>
              <span className="fm-breadcrumb-sep">/</span>
              <span className="fm-breadcrumb-item" onClick={() => { onSelectionChange([]); loadDirectory(segPath); }}>{seg}</span>
            </span>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="fm-toolbar">
        <div className="fm-toolbar-left">
          <Tooltip title="上传文件">
            <Button size="small" icon={<UploadOutlined />} onClick={() => fileInputRef.current?.click()}
              disabled={isRemote && !sessionId} />
          </Tooltip>
          <Tooltip title="新建文件夹">
            <Button size="small" icon={<FolderAddOutlined />} onClick={() => setMkdirModalOpen(true)}
              disabled={isRemote && !sessionId} />
          </Tooltip>
        </div>
      </div>

      {/* File list */}
      <div className="fm-file-list" onContextMenu={(e) => openContextMenu(e, null)}>
        {isRemote && !sessionId ? (
          <Empty description="请先选择 SSH 连接" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ marginTop: 40 }} />
        ) : loading ? (
          <div className="fm-loading"><Spin tip="加载中..." /></div>
        ) : files.length === 0 ? (
          <Empty description="空目录" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ marginTop: 40 }} />
        ) : (
          files.map((file) => {
            const isSelected = selectedFiles.includes(file.filename);
            return (
              <div
                key={file.filename}
                className={`fm-file-item ${file.isDir ? 'is-dir' : ''} ${isSelected ? 'selected' : ''}`}
                onClick={(e) => toggleSelect(file.filename, e)}
                onContextMenu={(e) => openContextMenu(e, file)}
                onDoubleClick={() => openFileItem(file)}
              >
                <div className="fm-file-info">
                  <span className="fm-file-icon">{getFileIcon(file)}</span>
                  <span className="fm-file-name" title={file.filename}>{file.filename}</span>
                </div>
                <div className="fm-file-meta">
                  <span className="fm-file-size">{file.isDir ? '-' : formatSize(file.attrs.size)}</span>
                  <span className="fm-file-date">{formatDate(file.attrs.mtime)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Hidden file input */}
      <input ref={fileInputRef} type="file" style={{ display: 'none' }} onChange={handleUpload} />

      {contextMenu.open && (
        <div
          className="fm-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {contextMenuItems.map((item) => (
            item.divider ? (
              <div key={item.key} className="fm-context-divider" />
            ) : (
              <button
                key={item.key}
                type="button"
                className={`fm-context-item ${item.danger ? 'danger' : ''}`}
                disabled={item.disabled}
                onClick={() => !item.disabled && handleContextMenuClick(item.key)}
              >
                <span className="fm-context-icon">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            )
          ))}
        </div>
      )}

      {/* Mkdir Modal */}
      <Modal title="新建文件夹" open={mkdirModalOpen} onOk={handleMkdir}
        onCancel={() => { setMkdirModalOpen(false); setNewDirName(''); }}
        okText="创建" cancelText="取消" width={360}>
        <Input placeholder="文件夹名称" value={newDirName}
          onChange={(e) => setNewDirName(e.target.value)} onPressEnter={handleMkdir} autoFocus />
      </Modal>

      <Modal title="新建文件" open={newFileModalOpen} onOk={handleCreateFile}
        onCancel={() => { setNewFileModalOpen(false); setNewFileName(''); }}
        okText="创建" cancelText="取消" width={360}>
        <Input placeholder="文件名，例如 app.log" value={newFileName}
          onChange={(e) => setNewFileName(e.target.value)} onPressEnter={handleCreateFile} autoFocus />
      </Modal>

      <Modal title="文件信息" open={infoModalOpen} footer={null}
        onCancel={() => setInfoModalOpen(false)} width={480}>
        {fileInfo && (
          <div className="fm-file-info-modal">
            <div><span>名称</span><strong>{fileInfo.name}</strong></div>
            <div><span>类型</span><strong>{fileInfo.isDir ? '文件夹' : '文件'}</strong></div>
            <div><span>大小</span><strong>{fileInfo.isDir ? '-' : formatSize(fileInfo.size)}</strong></div>
            <div><span>修改时间</span><strong>{formatDate(fileInfo.mtime)}</strong></div>
            {fileInfo.atime && <div><span>访问时间</span><strong>{formatDate(fileInfo.atime)}</strong></div>}
            {fileInfo.ctime && <div><span>创建/变更时间</span><strong>{formatDate(fileInfo.ctime)}</strong></div>}
            <div><span>权限</span><strong>{fileInfo.mode ? `0${(fileInfo.mode & 0o777).toString(8)}` : '-'}</strong></div>
            <div className="path"><span>路径</span><strong>{fileInfo.path}</strong></div>
          </div>
        )}
      </Modal>

      {/* Rename Modal */}
      <Modal title={`重命名: ${renameTarget?.filename || ''}`} open={renameModalOpen} onOk={handleRename}
        onCancel={() => { setRenameModalOpen(false); setRenameTarget(null); setRenameValue(''); }}
        okText="确定" cancelText="取消" width={360}>
        <Input placeholder="新名称" value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)} onPressEnter={handleRename} autoFocus />
      </Modal>
    </div>
  );
};

// ============ Main FileManager Component ============
const FileManager: React.FC<FileManagerProps> = ({ sshSessions }) => {
  const [selectedLocal, setSelectedLocal] = useState<string[]>([]);
  const [selectedRemote, setSelectedRemote] = useState<string[]>([]);
  const [localPath, setLocalPath] = useState('/');
  const [remotePath, setRemotePath] = useState('/');
  const [remoteSessionId, setRemoteSessionId] = useState<string | undefined>(
    sshSessions.length > 0 ? sshSessions[0].sessionId : undefined
  );
  const [transferTasks, setTransferTasks] = useState<TransferTask[]>([]);
  const [transferWindowOpen, setTransferWindowOpen] = useState(false);
  const [transferWindowPos, setTransferWindowPos] = useState({ x: 28, y: 84 });
  const [fileClipboard, setFileClipboard] = useState<FileClipboard | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [editorState, setEditorState] = useState<EditorState>({
    visible: false, filePath: '', fileName: '', fileType: 'local',
  });
  const transferPollRef = useRef<number | null>(null);
  const transferDragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const transferBubbleMovedRef = useRef(false);
  const transferTasksRef = useRef<TransferTask[]>([]);

  useEffect(() => {
    if (sshSessions.length > 0 && !remoteSessionId) {
      setRemoteSessionId(sshSessions[0].sessionId);
    }
  }, [sshSessions]);

  useEffect(() => {
    transferTasksRef.current = transferTasks;
  }, [transferTasks]);

  useEffect(() => {
    return () => {
      if (transferPollRef.current) {
        window.clearTimeout(transferPollRef.current);
      }
    };
  }, []);

  const stopTransferPolling = useCallback(() => {
    if (transferPollRef.current) {
      window.clearTimeout(transferPollRef.current);
      transferPollRef.current = null;
    }
  }, []);

  const pollTransferTasks = useCallback(() => {
    if (transferPollRef.current) return;
    transferPollRef.current = window.setTimeout(async () => {
      transferPollRef.current = null;
      try {
        const runningIds = transferTasksRef.current
          .filter(task => task.status === 'running')
          .map(task => task.id);
        if (runningIds.length === 0) {
          stopTransferPolling();
          return;
        }

        const updated = await Promise.all(runningIds.map(async (id) => {
          const res = await axios.get<TransferTask>(`/api/transfer/tasks/${id}`);
          return res.data;
        }));
        const updatedById = new Map(updated.map(task => [task.id, task]));
        let shouldRefresh = false;

        const nextTasks = transferTasksRef.current.map((task) => {
          const next = updatedById.get(task.id);
          if (!next) return task;
          if (task.status === 'running' && next.status !== 'running' && next.status !== 'canceled') {
            shouldRefresh = true;
          }
          return next;
        });

        transferTasksRef.current = nextTasks;
        setTransferTasks(nextTasks);

        if (shouldRefresh) {
          setRefreshTrigger(t => t + 1);
        }

        if (nextTasks.some(task => task.status === 'running')) {
          pollTransferTasks();
        }
      } catch (e: any) {
        stopTransferPolling();
        message.error(e.response?.data?.error || '获取传输进度失败');
      }
    }, 800);
  }, [stopTransferPolling]);

  const updateTransferTaskState = useCallback((updater: (tasks: TransferTask[]) => TransferTask[]) => {
    const nextTasks = updater(transferTasksRef.current);
    transferTasksRef.current = nextTasks;
    setTransferTasks(nextTasks);
    if (!nextTasks.some(task => task.status === 'running')) {
      stopTransferPolling();
    }
  }, [stopTransferPolling]);

  const startTransferTask = useCallback(async (
    direction: 'local-to-remote' | 'remote-to-local',
    items: Array<Record<string, string>>,
  ) => {
    const res = await axios.post<TransferTask>('/api/transfer/tasks', {
      direction,
      sessionId: remoteSessionId,
      items,
    });
    updateTransferTaskState(prev => [res.data, ...prev.filter(task => task.id !== res.data.id)]);
    setTransferWindowOpen(true);
    pollTransferTasks();
  }, [pollTransferTasks, remoteSessionId, updateTransferTaskState]);

  const handleCancelTransfer = async (taskId: string) => {
    try {
      const res = await axios.post<TransferTask>(`/api/transfer/tasks/${taskId}/cancel`);
      updateTransferTaskState(prev => prev.map(task => task.id === taskId ? res.data : task));
    } catch (e: any) {
      message.error(e.response?.data?.error || '取消失败');
    }
  };

  const handleRemoveTransferTask = (taskId: string) => {
    updateTransferTaskState(prev => prev.filter(task => task.id !== taskId));
  };

  const handleTransferDragStart = (e: React.MouseEvent) => {
    transferDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      x: transferWindowPos.x,
      y: transferWindowPos.y,
    };
    const handleMove = (event: MouseEvent) => {
      if (!transferDragRef.current) return;
      const nextX = transferDragRef.current.x + event.clientX - transferDragRef.current.startX;
      const nextY = transferDragRef.current.y + event.clientY - transferDragRef.current.startY;
      setTransferWindowPos({
        x: Math.max(8, Math.min(window.innerWidth - 360, nextX)),
        y: Math.max(8, Math.min(window.innerHeight - 140, nextY)),
      });
    };
    const handleUp = () => {
      transferDragRef.current = null;
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  const handleTransferBubbleDragStart = (e: React.MouseEvent) => {
    transferBubbleMovedRef.current = false;
    transferDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      x: transferWindowPos.x,
      y: transferWindowPos.y,
    };
    const handleMove = (event: MouseEvent) => {
      if (!transferDragRef.current) return;
      const deltaX = event.clientX - transferDragRef.current.startX;
      const deltaY = event.clientY - transferDragRef.current.startY;
      if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
        transferBubbleMovedRef.current = true;
      }
      setTransferWindowPos({
        x: Math.max(8, Math.min(window.innerWidth - 76, transferDragRef.current.x + deltaX)),
        y: Math.max(8, Math.min(window.innerHeight - 76, transferDragRef.current.y + deltaY)),
      });
    };
    const handleUp = () => {
      transferDragRef.current = null;
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  const handleTransferBubbleClick = () => {
    if (transferBubbleMovedRef.current) {
      transferBubbleMovedRef.current = false;
      return;
    }
    setTransferWindowOpen(true);
  };

  const handleContextUpload = async (localFilePath: string) => {
    if (!remoteSessionId) { message.warning('请先选择 SSH 连接'); return; }

    try {
      const filename = localFilePath.split('/').filter(Boolean).pop() || 'upload';
      const remoteFilePath = remotePath === '/' ? `/${filename}` : `${remotePath}/${filename}`;
      await startTransferTask('local-to-remote', [{ localPath: localFilePath, remotePath: remoteFilePath }]);
    } catch (e: any) {
      message.error(e.response?.data?.error || '上传失败');
    }
  };

  const handleContextDownload = async (remoteFilePath: string) => {
    if (!remoteSessionId) { message.warning('请先选择 SSH 连接'); return; }

    try {
      await startTransferTask('remote-to-local', [{ remotePath: remoteFilePath, localDir: localPath }]);
    } catch (e: any) {
      message.error(e.response?.data?.error || '下载失败');
    }
  };

  const runningTransferCount = transferTasks.filter(task => task.status === 'running').length;
  const latestTransferTask = transferTasks[0];

  return (
    <div className="fm-container">
      {/* Left panel: Local */}
      <div className="fm-half">
        <FilePanel
          title="本地文件"
          icon={<LaptopOutlined style={{ color: '#1890ff', marginRight: 6 }} />}
          type="local"
          sshSessions={sshSessions}
          selectedFiles={selectedLocal}
          onSelectionChange={setSelectedLocal}
          onPathChange={setLocalPath}
          refreshTrigger={refreshTrigger}
          onOpenEditor={setEditorState}
          onUploadToRemote={handleContextUpload}
          clipboard={fileClipboard}
          onClipboardChange={setFileClipboard}
        />
      </div>

      {/* File Editor */}
      <FileEditor
        visible={editorState.visible}
        onClose={() => setEditorState(prev => ({ ...prev, visible: false }))}
        filePath={editorState.filePath}
        fileName={editorState.fileName}
        fileType={editorState.fileType}
        sessionId={editorState.sessionId}
        onSaved={() => setRefreshTrigger(t => t + 1)}
      />

      {/* Right panel: Remote */}
      <div className="fm-half">
        <FilePanel
          title="远程文件"
          icon={<CloudOutlined style={{ color: '#52c41a', marginRight: 6 }} />}
          type="remote"
          sessionId={remoteSessionId}
          sshSessions={sshSessions}
          onSessionChange={setRemoteSessionId}
          selectedFiles={selectedRemote}
          onSelectionChange={setSelectedRemote}
          onPathChange={setRemotePath}
          refreshTrigger={refreshTrigger}
          onOpenEditor={setEditorState}
          onDownloadToLocal={handleContextDownload}
          clipboard={fileClipboard}
          onClipboardChange={setFileClipboard}
        />
      </div>

      {transferWindowOpen && (
        <div
          className="fm-transfer-float"
          style={{ left: transferWindowPos.x, top: transferWindowPos.y }}
        >
          <div className="fm-transfer-float-header" onMouseDown={handleTransferDragStart}>
            <div>
              <div className="fm-transfer-title">传输任务</div>
              <div className="fm-transfer-subtitle">后台上传 / 下载进度</div>
            </div>
            <Button
              type="text"
              size="small"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => setTransferWindowOpen(false)}
            >
              ×
            </Button>
          </div>
          <div className="fm-transfer-float-body">
            {transferTasks.length === 0 ? (
              <div className="fm-transfer-idle">暂无传输任务</div>
            ) : transferTasks.map((task) => (
              <div key={task.id} className={`fm-transfer-card ${task.status}`}>
                <div className="fm-transfer-card-top">
                  <span>{task.direction === 'local-to-remote' ? '上传' : '下载'}</span>
                  <span className="status">{task.status === 'running' ? '进行中' : task.status === 'completed' ? '已完成' : task.status === 'canceled' ? '已取消' : '失败'}</span>
                </div>
                <Progress percent={task.percent} size="small" status={task.status === 'failed' ? 'exception' : task.status === 'completed' ? 'success' : 'active'} />
                <div className="fm-transfer-detail">
                  <span>{task.currentStep || '-'}</span>
                  <span>{task.completedFiles}/{task.totalFiles || '-'} 文件 · {formatSize(task.transferredBytes)} / {task.totalBytes ? formatSize(task.totalBytes) : '-'}</span>
                  {task.currentItem && <span className="fm-transfer-current" title={task.currentItem}>{task.currentItem}</span>}
                  {task.error && <span className="fm-transfer-error">{task.error}</span>}
                  {task.status === 'running' && (
                    <Button
                      size="small"
                      danger
                      icon={<StopOutlined />}
                      onClick={() => handleCancelTransfer(task.id)}
                      disabled={task.cancelRequested}
                      block
                    >
                      {task.cancelRequested ? '取消中...' : '取消传输'}
                    </Button>
                  )}
                  {task.status !== 'running' && (
                    <Button
                      size="small"
                      type="text"
                      onClick={() => handleRemoveTransferTask(task.id)}
                      block
                    >
                      移除记录
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {!transferWindowOpen && (
        <button
          type="button"
          className={`fm-transfer-bubble ${runningTransferCount > 0 ? 'running' : ''}`}
          style={{ left: transferWindowPos.x, top: transferWindowPos.y }}
          onMouseDown={handleTransferBubbleDragStart}
          onClick={handleTransferBubbleClick}
          title="打开传输任务"
        >
          <SwapOutlined />
          {runningTransferCount > 0 && <span className="fm-transfer-bubble-badge">{runningTransferCount}</span>}
          <span className="fm-transfer-bubble-text">
            {runningTransferCount > 0 ? '传输中' : latestTransferTask ? '传输' : '任务'}
          </span>
        </button>
      )}
    </div>
  );
};

export default FileManager;
