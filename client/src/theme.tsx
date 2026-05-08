import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';

export interface ThemeColors {
  primary: string;
  primaryLight: string;
  primaryDark: string;
  bgMain: string;
  bgSidebar: string;
  bgCard: string;
  bgInput: string;
  border: string;
  text: string;
  textSecondary: string;
  accent: string;
}

export interface PresetTheme {
  name: string;
  icon: string;
  colors: ThemeColors;
}

export const presetThemes: PresetTheme[] = [
  {
    name: '控制台',
    icon: '●',
    colors: {
      primary: '#2dd4bf',
      primaryLight: '#5eead4',
      primaryDark: '#0f766e',
      bgMain: '#0b0f14',
      bgSidebar: '#111820',
      bgCard: 'rgba(45, 212, 191, 0.07)',
      bgInput: 'rgba(8, 13, 19, 0.72)',
      border: 'rgba(148, 163, 184, 0.18)',
      text: '#dbe4ee',
      textSecondary: '#7f8c9d',
      accent: '#f59e0b',
    },
  },
  {
    name: '石墨',
    icon: '●',
    colors: {
      primary: '#94a3b8',
      primaryLight: '#cbd5e1',
      primaryDark: '#475569',
      bgMain: '#09090b',
      bgSidebar: '#121216',
      bgCard: 'rgba(148, 163, 184, 0.08)',
      bgInput: 'rgba(12, 12, 16, 0.74)',
      border: 'rgba(148, 163, 184, 0.2)',
      text: '#e4e4e7',
      textSecondary: '#8a8a93',
      accent: '#22c55e',
    },
  },
  {
    name: '海港',
    icon: '●',
    colors: {
      primary: '#38bdf8',
      primaryLight: '#7dd3fc',
      primaryDark: '#0369a1',
      bgMain: '#071016',
      bgSidebar: '#0d1820',
      bgCard: 'rgba(56, 189, 248, 0.07)',
      bgInput: 'rgba(7, 16, 22, 0.72)',
      border: 'rgba(125, 211, 252, 0.18)',
      text: '#dbeafe',
      textSecondary: '#8296a8',
      accent: '#a3e635',
    },
  },
  {
    name: '墨绿',
    icon: '●',
    colors: {
      primary: '#34d399',
      primaryLight: '#86efac',
      primaryDark: '#047857',
      bgMain: '#07110d',
      bgSidebar: '#0d1a14',
      bgCard: 'rgba(52, 211, 153, 0.07)',
      bgInput: 'rgba(7, 17, 13, 0.72)',
      border: 'rgba(134, 239, 172, 0.16)',
      text: '#dcfce7',
      textSecondary: '#83968b',
      accent: '#fbbf24',
    },
  },
  {
    name: '琥珀',
    icon: '●',
    colors: {
      primary: '#f59e0b',
      primaryLight: '#fbbf24',
      primaryDark: '#b45309',
      bgMain: '#120e08',
      bgSidebar: '#1a140c',
      bgCard: 'rgba(245, 158, 11, 0.07)',
      bgInput: 'rgba(18, 14, 8, 0.72)',
      border: 'rgba(251, 191, 36, 0.17)',
      text: '#f8ead0',
      textSecondary: '#9b8a72',
      accent: '#38bdf8',
    },
  },
  {
    name: '霜白',
    icon: '●',
    colors: {
      primary: '#2563eb',
      primaryLight: '#60a5fa',
      primaryDark: '#1d4ed8',
      bgMain: '#eef2f7',
      bgSidebar: '#f8fafc',
      bgCard: 'rgba(37, 99, 235, 0.08)',
      bgInput: 'rgba(255, 255, 255, 0.9)',
      border: 'rgba(15, 23, 42, 0.12)',
      text: '#172033',
      textSecondary: '#64748b',
      accent: '#059669',
    },
  },
];

interface ThemeContextType {
  currentTheme: PresetTheme;
  setTheme: (theme: PresetTheme) => void;
  setCustomColor: (primary: string) => void;
  customColor: string;
}

const ThemeContext = createContext<ThemeContextType>({
  currentTheme: presetThemes[0],
  setTheme: () => {},
  setCustomColor: () => {},
  customColor: '',
});

export const useTheme = () => useContext(ThemeContext);

function generateThemeFromPrimary(primary: string): ThemeColors {
  // 根据主色调生成完整的主题色
  const hex = primary.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  const lighten = (amount: number) => {
    const nr = Math.min(255, r + amount);
    const ng = Math.min(255, g + amount);
    const nb = Math.min(255, b + amount);
    return `rgb(${nr}, ${ng}, ${nb})`;
  };

  const darken = (amount: number) => {
    const nr = Math.max(0, r - amount);
    const ng = Math.max(0, g - amount);
    const nb = Math.max(0, b - amount);
    return `rgb(${nr}, ${ng}, ${nb})`;
  };

  // 根据亮度决定文字颜色
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const textColor = luminance > 0.5 ? '#1a1a2e' : '#dfe6e9';

  return {
    primary,
    primaryLight: lighten(60),
    primaryDark: darken(30),
    bgMain: darken(180),
    bgSidebar: darken(160),
    bgCard: `rgba(${r}, ${g}, ${b}, 0.08)`,
    bgInput: `rgba(${Math.max(0, r - 150)}, ${Math.max(0, g - 150)}, ${Math.max(0, b - 150)}, 0.5)`,
    border: `rgba(${r}, ${g}, ${b}, 0.2)`,
    text: '#dfe6e9',
    textSecondary: '#636e72',
    accent: luminance > 0.4 ? darken(60) : lighten(100),
  };
}

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currentTheme, setCurrentTheme] = useState<PresetTheme>(() => {
    const saved = localStorage.getItem('terminal-theme');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        const legacyThemes = ['星空紫', '樱花粉', '薄荷绿', '深海蓝', '日落橙', '极光绿'];
        if (!legacyThemes.includes(parsed?.name)) {
          return parsed;
        }
      } catch {}
    }
    return presetThemes[0];
  });

  const [customColor, setCustomColor] = useState(() => {
    return localStorage.getItem('terminal-custom-color') || '#6c5ce7';
  });

  useEffect(() => {
    localStorage.setItem('terminal-theme', JSON.stringify(currentTheme));
    applyTheme(currentTheme.colors);
  }, [currentTheme]);

  const applyTheme = (colors: ThemeColors) => {
    const root = document.documentElement;
    root.style.setProperty('--color-primary', colors.primary);
    root.style.setProperty('--color-primary-light', colors.primaryLight);
    root.style.setProperty('--color-primary-dark', colors.primaryDark);
    root.style.setProperty('--color-bg-main', colors.bgMain);
    root.style.setProperty('--color-bg-sidebar', colors.bgSidebar);
    root.style.setProperty('--color-bg-card', colors.bgCard);
    root.style.setProperty('--color-bg-input', colors.bgInput);
    root.style.setProperty('--color-border', colors.border);
    root.style.setProperty('--color-text', colors.text);
    root.style.setProperty('--color-text-secondary', colors.textSecondary);
    root.style.setProperty('--color-accent', colors.accent);
  };

  const setTheme = (theme: PresetTheme) => {
    setCurrentTheme(theme);
  };

  const handleSetCustomColor = (color: string) => {
    setCustomColor(color);
    localStorage.setItem('terminal-custom-color', color);
    const colors = generateThemeFromPrimary(color);
    setCurrentTheme({
      name: '自定义',
      icon: '🎨',
      colors,
    });
  };

  return (
    <ThemeContext.Provider
      value={{
        currentTheme,
        setTheme,
        setCustomColor: handleSetCustomColor,
        customColor,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};
