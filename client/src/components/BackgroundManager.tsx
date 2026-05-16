import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Button, Input, message, Tooltip, Upload, Empty, Popconfirm } from 'antd';
import {
  PictureOutlined, PlusOutlined, DeleteOutlined,
  CheckCircleFilled, StopOutlined, LinkOutlined,
  UploadOutlined, EyeOutlined, CloseOutlined,
} from '@ant-design/icons';
import {
  listBackgrounds, addBackground, removeBackground,
  getActiveBackground, setActiveBackground, getBgOpacity, setBgOpacity,
  type BackgroundItem,
} from '../storage/localData';

interface BackgroundManagerProps {
  visible: boolean;
  onClose: () => void;
  onChange: (url: string | null) => void;
  onOpacityChange: (value: number) => void;
}

const BackgroundManager: React.FC<BackgroundManagerProps> = ({ visible, onClose, onChange, onOpacityChange }) => {
  const [backgrounds, setBackgrounds] = useState<BackgroundItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState<'url' | 'upload' | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [opacity, setOpacity] = useState(15);
  const panelRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(() => {
    setBackgrounds(listBackgrounds());
    setActiveId(getActiveBackground());
    setOpacity(getBgOpacity());
  }, []);

  useEffect(() => {
    if (visible) reload();
  }, [visible, reload]);

  // 应用背景
  const handleApply = useCallback((id: string) => {
    const bg = backgrounds.find((b) => b.id === id);
    if (!bg) return;
    setActiveBackground(id);
    setActiveId(id);
    onChange(bg.url);
    message.success(`已应用背景: ${bg.name}`);
  }, [backgrounds, onChange]);

  // 取消背景
  const handleCancel = useCallback(() => {
    setActiveBackground(null);
    setActiveId(null);
    onChange(null);
    message.info('已取消背景');
  }, [onChange]);

  // 透明度变更
  const handleOpacityChange = useCallback((val: number) => {
    setOpacity(val);
    setBgOpacity(val);
    onOpacityChange(val);
  }, [onOpacityChange]);

  // 删除背景
  const handleDelete = useCallback((id: string) => {
    removeBackground(id);
    if (activeId === id) {
      setActiveId(null);
      onChange(null);
    }
    reload();
    message.success('已删除');
  }, [activeId, onChange, reload]);

  // 添加 URL 背景
  const handleAddUrl = useCallback(() => {
    const url = urlInput.trim();
    if (!url) {
      message.warning('请输入图片地址');
      return;
    }
    if (!/^https?:\/\/.+/i.test(url) && !url.startsWith('data:')) {
      message.warning('请输入有效的图片 URL');
      return;
    }
    setSaving(true);
    const name = nameInput.trim() || url.split('/').pop()?.split('?')[0] || '网络图片';
    addBackground({ name, url, type: 'url' });
    setUrlInput('');
    setNameInput('');
    setAddMode(null);
    setSaving(false);
    reload();
    message.success('已添加');
  }, [urlInput, nameInput, reload]);

  // 上传本地图片（转 base64 存储）
  const handleUpload = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      message.error('请选择图片文件');
      return false;
    }
    if (file.size > 5 * 1024 * 1024) {
      message.error('图片大小不能超过 5MB');
      return false;
    }
    setSaving(true);
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      const name = nameInput.trim() || file.name.replace(/\.[^.]+$/, '');
      addBackground({ name, url: dataUrl, type: 'upload' });
      setNameInput('');
      setAddMode(null);
      setSaving(false);
      reload();
      message.success('已添加');
    };
    reader.onerror = () => {
      setSaving(false);
      message.error('读取文件失败');
    };
    reader.readAsDataURL(file);
    return false; // 阻止 antd 默认上传
  }, [nameInput, reload]);

  if (!visible) return null;

  return (
    <div className="bg-manager-overlay" onClick={onClose}>
      <div className="bg-manager-panel" ref={panelRef} onClick={(e) => e.stopPropagation()}>
        {/* 头部 */}
        <div className="bg-manager-header">
          <div className="bg-manager-title">
            <PictureOutlined />
            <span>背景图片</span>
            <span className="bg-manager-count">{backgrounds.length} 张</span>
          </div>
          <button className="bg-manager-close" onClick={onClose}>
            <CloseOutlined />
          </button>
        </div>

        {/* 当前状态 */}
        {activeId && (
          <div className="bg-manager-active-bar">
            <CheckCircleFilled style={{ color: '#52c41a' }} />
            <span>当前已应用背景</span>
            <Button size="small" icon={<StopOutlined />} onClick={handleCancel}>
              取消背景
            </Button>
          </div>
        )}

        {/* 透明度控制 */}
        {activeId && (
          <div className="bg-opacity-control">
            <div className="bg-opacity-label">
              <span>透明度</span>
              <span className="bg-opacity-value">{opacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={opacity}
              onChange={(e) => handleOpacityChange(Number(e.target.value))}
              className="bg-opacity-slider"
            />
            <div className="bg-opacity-marks">
              <span onClick={() => handleOpacityChange(5)}>淡</span>
              <span onClick={() => handleOpacityChange(15)}>标准</span>
              <span onClick={() => handleOpacityChange(40)}>浓</span>
              <span onClick={() => handleOpacityChange(80)}>深</span>
            </div>
          </div>
        )}

        {/* 图片列表 */}
        <div className="bg-manager-list">
          {backgrounds.length === 0 && !addMode ? (
            <Empty
              description="暂无背景图片"
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              style={{ padding: '40px 0' }}
            />
          ) : (
            backgrounds.map((bg) => (
              <div
                key={bg.id}
                className={`bg-manager-card ${activeId === bg.id ? 'active' : ''}`}
              >
                <div className="bg-card-preview">
                  <img src={bg.url} alt={bg.name} loading="lazy" />
                  {activeId === bg.id && (
                    <div className="bg-card-active-badge">
                      <CheckCircleFilled /> 使用中
                    </div>
                  )}
                  <div className="bg-card-overlay">
                    <Tooltip title="预览">
                      <button
                        className="bg-card-action-btn"
                        onClick={() => setPreviewUrl(bg.url)}
                      >
                        <EyeOutlined />
                      </button>
                    </Tooltip>
                    {activeId !== bg.id ? (
                      <Tooltip title="使用此背景">
                        <button
                          className="bg-card-action-btn apply"
                          onClick={() => handleApply(bg.id)}
                        >
                          <CheckCircleFilled />
                        </button>
                      </Tooltip>
                    ) : (
                      <Tooltip title="取消背景">
                        <button
                          className="bg-card-action-btn cancel"
                          onClick={handleCancel}
                        >
                          <StopOutlined />
                        </button>
                      </Tooltip>
                    )}
                    <Popconfirm
                      title="确定删除此背景？"
                      onConfirm={() => handleDelete(bg.id)}
                      okText="删除"
                      cancelText="取消"
                    >
                      <Tooltip title="删除">
                        <button className="bg-card-action-btn delete">
                          <DeleteOutlined />
                        </button>
                      </Tooltip>
                    </Popconfirm>
                  </div>
                </div>
                <div className="bg-card-info">
                  <span className="bg-card-name">{bg.name}</span>
                  <span className="bg-card-type">
                    {bg.type === 'url' ? <LinkOutlined /> : <UploadOutlined />}
                    {bg.type === 'url' ? '网络' : '本地'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* 添加区域 */}
        {addMode ? (
          <div className="bg-manager-add-form">
            <div className="bg-add-header">
              <span>{addMode === 'url' ? '添加网络图片' : '上传本地图片'}</span>
              <button className="bg-add-close" onClick={() => { setAddMode(null); setUrlInput(''); setNameInput(''); }}>
                <CloseOutlined />
              </button>
            </div>
            <Input
              placeholder="名称（可选）"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              size="small"
              allowClear
            />
            {addMode === 'url' ? (
              <>
                <Input
                  placeholder="输入图片 URL（https://...）"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onPressEnter={handleAddUrl}
                  size="small"
                  allowClear
                  prefix={<LinkOutlined style={{ color: 'var(--color-text-secondary)' }} />}
                />
                <div className="bg-add-actions">
                  <Button type="primary" size="small" onClick={handleAddUrl} loading={saving}>
                    添加
                  </Button>
                  <Button size="small" onClick={() => { setAddMode(null); setUrlInput(''); setNameInput(''); }}>
                    取消
                  </Button>
                </div>
              </>
            ) : (
              <Upload
                accept="image/*"
                showUploadList={false}
                beforeUpload={handleUpload}
                style={{ width: '100%' }}
              >
                <div className="bg-upload-zone">
                  <UploadOutlined style={{ fontSize: 24, marginBottom: 8 }} />
                  <span>点击或拖拽图片到此处</span>
                  <span className="bg-upload-hint">支持 JPG / PNG / GIF / WebP，最大 5MB</span>
                </div>
              </Upload>
            )}
          </div>
        ) : (
          <div className="bg-manager-add-btns">
            <Button
              type="dashed"
              icon={<LinkOutlined />}
              onClick={() => setAddMode('url')}
              block
              size="small"
            >
              添加网络图片
            </Button>
            <Button
              type="dashed"
              icon={<UploadOutlined />}
              onClick={() => setAddMode('upload')}
              block
              size="small"
            >
              上传本地图片
            </Button>
          </div>
        )}
      </div>

      {/* 全屏预览 */}
      {previewUrl && (
        <div className="bg-preview-overlay" onClick={() => setPreviewUrl(null)}>
          <div className="bg-preview-container" onClick={(e) => e.stopPropagation()}>
            <img src={previewUrl} alt="预览" />
            <button className="bg-preview-close" onClick={() => setPreviewUrl(null)}>
              <CloseOutlined />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default BackgroundManager;
