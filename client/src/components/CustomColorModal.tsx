import React, { useState } from 'react';
import { Modal, Input, Button, message } from 'antd';
import { useTheme } from '../theme';

interface CustomColorModalProps {
  open: boolean;
  onClose: () => void;
}

const presetColors = [
  '#6c5ce7', '#a29bfe', '#0984e3', '#74b9ff',
  '#00b894', '#55efc4', '#00cec9', '#81ecec',
  '#e17055', '#fab1a0', '#fd79a8', '#e84393',
  '#fdcb6e', '#f9ca24', '#ff7675', '#d63031',
];

const CustomColorModal: React.FC<CustomColorModalProps> = ({ open, onClose }) => {
  const { customColor, setCustomColor } = useTheme();
  const [inputColor, setInputColor] = useState(customColor);

  const handleApply = () => {
    if (!/^#[0-9A-Fa-f]{6}$/.test(inputColor)) {
      message.error('请输入有效的颜色值，如 #6c5ce7');
      return;
    }
    setCustomColor(inputColor);
    message.success('主题已更新');
    onClose();
  };

  return (
    <Modal
      title="🎨 自定义主题颜色"
      open={open}
      onCancel={onClose}
      footer={null}
      width={360}
      className="custom-color-modal"
    >
      <div className="color-preview" style={{ background: inputColor }}>
        <span>预览效果</span>
      </div>

      <div className="color-presets">
        {presetColors.map((color) => (
          <button
            key={color}
            className={`color-preset ${inputColor === color ? 'active' : ''}`}
            style={{ background: color }}
            onClick={() => setInputColor(color)}
          />
        ))}
      </div>

      <div className="color-input-group">
        <Input
          value={inputColor}
          onChange={(e) => setInputColor(e.target.value)}
          placeholder="#6c5ce7"
          prefix={<span style={{ color: inputColor }}>●</span>}
          maxLength={7}
        />
        <input
          type="color"
          value={inputColor}
          onChange={(e) => setInputColor(e.target.value)}
          className="native-color-picker"
        />
      </div>

      <Button type="primary" block onClick={handleApply} style={{ marginTop: 16 }}>
        应用主题
      </Button>
    </Modal>
  );
};

export default CustomColorModal;
