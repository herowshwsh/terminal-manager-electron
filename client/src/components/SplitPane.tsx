import React, { useCallback, useRef, useEffect, useState } from 'react';

interface SplitPaneProps {
  direction: 'horizontal' | 'vertical';
  sizes: number[]; // 百分比数组，如 [50, 50]
  onResize?: (sizes: number[]) => void;
  children: React.ReactNode[];
  minSize?: number; // 最小像素，默认 200
}

const SplitPane: React.FC<SplitPaneProps> = ({
  direction,
  sizes,
  onResize,
  children,
  minSize = 200,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{
    startPos: number;
    startSizes: number[];
    containerSize: number;
    index: number;
  } | null>(null);

  const isHorizontal = direction === 'horizontal';

  const handleMouseDown = useCallback(
    (index: number) => (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const containerSize = isHorizontal ? rect.width : rect.height;
      dragStateRef.current = {
        startPos: isHorizontal ? e.clientX : e.clientY,
        startSizes: [...sizes],
        containerSize,
        index,
      };
      setDragging(true);
    },
    [sizes, isHorizontal]
  );

  useEffect(() => {
    if (!dragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      const state = dragStateRef.current;
      if (!state || !containerRef.current) return;

      const currentPos = isHorizontal ? e.clientX : e.clientY;
      const delta = currentPos - state.startPos;
      const deltaPercent = (delta / state.containerSize) * 100;

      const leftMinPercent = (minSize / state.containerSize) * 100;
      const rightMinPercent = (minSize / state.containerSize) * 100;

      const leftSize = Math.max(
        leftMinPercent,
        Math.min(100 - rightMinPercent, state.startSizes[state.index] + deltaPercent)
      );
      const rightSize = 100 - leftSize;

      const newSizes = [...state.startSizes];
      newSizes[state.index] = leftSize;
      newSizes[state.index + 1] = rightSize;

      // 更新 DOM 直接（避免 React 重渲染延迟）
      const container = containerRef.current;
      const children = container.querySelectorAll(':scope > .split-pane-child');
      children.forEach((child, i) => {
        const el = child as HTMLElement;
        el.style.flexBasis = `${newSizes[i]}%`;
      });

      // 存储新尺寸，mouseup 时通知父组件
      state.startSizes = newSizes;
    };

    const handleMouseUp = () => {
      const state = dragStateRef.current;
      if (state && onResize) {
        onResize(state.startSizes);
      }
      dragStateRef.current = null;
      setDragging(false);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dragging, isHorizontal, minSize, onResize]);

  return (
    <div
      ref={containerRef}
      className="split-pane-container"
      style={{
        display: 'flex',
        flexDirection: isHorizontal ? 'row' : 'column',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        cursor: dragging ? (isHorizontal ? 'col-resize' : 'row-resize') : 'default',
        userSelect: dragging ? 'none' : 'auto',
      }}
    >
      {React.Children.map(children, (child, index) => (
        <React.Fragment key={index}>
          {index > 0 && (
            <div
              className={`split-pane-divider ${isHorizontal ? 'horizontal' : 'vertical'}`}
              style={{
                flexShrink: 0,
                width: isHorizontal ? 4 : '100%',
                height: isHorizontal ? '100%' : 4,
                background: dragging ? 'var(--color-primary, #e94560)' : '#333',
                cursor: isHorizontal ? 'col-resize' : 'row-resize',
                transition: dragging ? 'none' : 'background 0.2s',
                zIndex: 10,
              }}
              onMouseDown={handleMouseDown(index - 1)}
            />
          )}
          <div
            className="split-pane-child"
            style={{
              flex: `0 0 ${sizes[index]}%`,
              minWidth: isHorizontal ? minSize : undefined,
              minHeight: isHorizontal ? undefined : minSize,
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            {child}
          </div>
        </React.Fragment>
      ))}
    </div>
  );
};

export default SplitPane;
