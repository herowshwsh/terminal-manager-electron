import React, { useState, useRef, useCallback } from 'react';
import { Button, Tooltip, message } from 'antd';
import { PaperClipOutlined, PictureOutlined, FileOutlined } from '@ant-design/icons';
import axios from 'axios';

interface UploadedFile {
  id: string;
  originalName: string;
  filename: string;
  path: string;
  size: number;
  mimetype: string;
  url: string;
  uploadedAt: string;
}

interface UploadAttachmentProps {
  onUploaded?: (file: UploadedFile) => void;
}

const isImageFile = (name: string) => /\.(jpg|jpeg|png|gif|bmp|webp|svg|ico)$/i.test(name);

const formatSize = (bytes: number) => {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
};

const UploadAttachment: React.FC<UploadAttachmentProps> = ({ onUploaded }) => {
  const [uploading, setUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<UploadedFile | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const doUpload = useCallback(async (file: File) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await axios.post('/api/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const uploaded: UploadedFile = res.data;
      message.success(`已上传: ${uploaded.originalName} (${formatSize(uploaded.size)})`);
      setPreviewFile(uploaded);
      onUploaded?.(uploaded);
    } catch (e: any) {
      message.error(e.response?.data?.error || '上传失败');
    } finally {
      setUploading(false);
    }
  }, [onUploaded]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) doUpload(file);
    e.target.value = '';
  };

  const handlePaste = useCallback((e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          doUpload(file);
          break;
        }
      }
    }
  }, [doUpload]);

  React.useEffect(() => {
    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
  }, [handlePaste]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const file = e.dataTransfer.files[0];
    if (file) doUpload(file);
  }, [doUpload]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // 悬停 📎 按钮时的预览内容
  const hoverPreview = previewFile ? (
    <div className="upload-hover-preview">
      <div className="upload-hover-name">
        {isImageFile(previewFile.originalName) ? <PictureOutlined /> : <FileOutlined />}
        <span>{previewFile.originalName}</span>
      </div>
      <div className="upload-hover-meta">{formatSize(previewFile.size)}</div>
      <div className="upload-hover-path">{previewFile.path}</div>
    </div>
  ) : '上传附件 (支持粘贴/拖拽)';

  return (
    <div className="upload-attachment" onDrop={handleDrop} onDragOver={handleDragOver}>
      <input
        ref={fileInputRef}
        type="file"
        style={{ display: 'none' }}
        onChange={handleFileChange}
        accept="image/*,.pdf,.txt,.md,.json,.csv,.xml,.yaml,.yml,.sh,.py,.js,.ts,.tsx,.jsx,.html,.css,.zip,.tar,.gz"
      />
      <Tooltip title={hoverPreview} overlayClassName="upload-tooltip-overlay">
        <Button
          type="text"
          icon={<PaperClipOutlined />}
          loading={uploading}
          onClick={() => fileInputRef.current?.click()}
          className={`upload-btn ${previewFile ? 'has-file' : ''}`}
        />
      </Tooltip>
    </div>
  );
};

export default UploadAttachment;
export type { UploadedFile };
