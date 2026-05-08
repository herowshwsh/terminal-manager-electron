import React from 'react';
import { Tooltip } from 'antd';
import { BgColorsOutlined } from '@ant-design/icons';
import { useTheme, presetThemes, PresetTheme } from '../theme';

interface ThemeSwitcherProps {
  onOpenCustom: () => void;
}

const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ onOpenCustom }) => {
  const { currentTheme, setTheme } = useTheme();

  return (
    <div className="theme-switcher">
      <div className="theme-switcher-header">
        <BgColorsOutlined /> 主题
      </div>
      <div className="theme-options">
        {presetThemes.map((theme) => (
          <Tooltip key={theme.name} title={theme.name} placement="right">
            <button
              className={`theme-btn ${currentTheme.name === theme.name ? 'active' : ''}`}
              onClick={() => setTheme(theme)}
              style={{
                background: `linear-gradient(135deg, ${theme.colors.primary} 0%, ${theme.colors.primaryLight} 100%)`,
              }}
            >
              <span className="theme-icon">{theme.icon}</span>
            </button>
          </Tooltip>
        ))}
        <Tooltip title="自定义颜色" placement="right">
          <button
            className={`theme-btn custom ${currentTheme.name === '自定义' ? 'active' : ''}`}
            onClick={onOpenCustom}
          >
            <span className="theme-icon">+</span>
          </button>
        </Tooltip>
      </div>
    </div>
  );
};

export default ThemeSwitcher;
