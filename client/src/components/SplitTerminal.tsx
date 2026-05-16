import React, { useState, useCallback, useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import SplitPane from './SplitPane';
import TerminalComponent from './Terminal';
import SSHTerminal from './SSHTerminal';
import { SSHConfig } from './SSHConnectionDialog';

export interface SplitNode {
  id: string;
  type: 'terminal' | 'split';
  direction?: 'horizontal' | 'vertical';
  children?: SplitNode[];
  terminalId?: string;
  size?: number; // 百分比
}

interface TabTerminal {
  id: string;
  type: 'local' | 'ssh';
  sshConfig?: SSHConfig;
}

interface SplitTerminalProps {
  tabId: string;
  tabType: 'local' | 'ssh';
  sshConfig?: SSHConfig;
  activationKey?: number;
  wsUrl: string;
  sshWsUrl: string;
  terminalSendInputMap: React.MutableRefObject<Map<string, (data: string) => void>>;
  lastFocusedSendInput: React.MutableRefObject<((data: string) => void) | null>;
  onSSHConnected?: (sessionId: string, config: SSHConfig) => void;
  onSSHDisconnected?: (sessionId: string) => void;
  onSSHConnectionError?: (sessionId: string, config: SSHConfig, message: string) => void;
  onFirstInput?: (input: string) => void;
  bgEnabled?: boolean;
}

export interface SplitTerminalHandle {
  splitHorizontal: () => void;
  splitVertical: () => void;
  closeFocused: () => boolean; // 返回 false 表示只剩一个面板
  moveFocusLeft: () => void;
  moveFocusRight: () => void;
  moveFocusUp: () => void;
  moveFocusDown: () => void;
  getTerminalIds: () => string[];
  getFocusedTerminalId: () => string;
}

function createTerminalNode(terminalId?: string): SplitNode {
  return {
    id: uuidv4(),
    type: 'terminal',
    terminalId: terminalId || uuidv4(),
    size: 100,
  };
}

// 收集所有 terminal 节点（前序遍历）
function collectTerminalNodes(node: SplitNode): SplitNode[] {
  if (node.type === 'terminal') return [node];
  const result: SplitNode[] = [];
  if (node.children) {
    for (const child of node.children) {
      result.push(...collectTerminalNodes(child));
    }
  }
  return result;
}

// 查找包含指定 terminalId 的节点路径
function findPath(node: SplitNode, terminalId: string, path: SplitNode[] = []): SplitNode[] | null {
  if (node.type === 'terminal' && node.terminalId === terminalId) {
    return [...path, node];
  }
  if (node.children) {
    for (const child of node.children) {
      const found = findPath(child, terminalId, [...path, node]);
      if (found) return found;
    }
  }
  return null;
}

// 获取相邻 terminal（左右或上下）
function getAdjacentTerminal(
  root: SplitNode,
  currentTerminalId: string,
  direction: 'left' | 'right' | 'up' | 'down'
): string | null {
  const terminals = collectTerminalNodes(root);
  const currentIndex = terminals.findIndex((t) => t.terminalId === currentTerminalId);
  if (currentIndex === -1) return null;

  // 简单策略：按遍历顺序左右移动
  if (direction === 'left' || direction === 'up') {
    const prevIndex = currentIndex - 1;
    if (prevIndex >= 0) return terminals[prevIndex].terminalId || null;
  } else {
    const nextIndex = currentIndex + 1;
    if (nextIndex < terminals.length) return terminals[nextIndex].terminalId || null;
  }
  return null;
}

// 在树中查找节点
function findNode(node: SplitNode, id: string): SplitNode | null {
  if (node.id === id) return node;
  if (node.children) {
    for (const child of node.children) {
      const found = findNode(child, id);
      if (found) return found;
    }
  }
  return null;
}

// 查找 terminalId 所在的父 split 节点
function findParentSplit(root: SplitNode, terminalId: string): SplitNode | null {
  if (root.children) {
    for (const child of root.children) {
      if (child.type === 'terminal' && child.terminalId === terminalId) return root;
      const found = findParentSplit(child, terminalId);
      if (found) return found;
    }
  }
  return null;
}

// 从树中移除 terminal 节点，返回新根（如果需要 unwrap 则处理）
function removeTerminalNode(root: SplitNode, terminalId: string): SplitNode {
  if (root.type === 'terminal') {
    if (root.terminalId === terminalId) return root; // 不应该移除根
    return root;
  }

  if (!root.children) return root;

  const newChildren = root.children
    .map((child) => {
      if (child.type === 'terminal' && child.terminalId === terminalId) return null;
      if (child.type === 'split') return removeTerminalNode(child, terminalId);
      return child;
    })
    .filter(Boolean) as SplitNode[];

  if (newChildren.length === 0) return root; // 不应该为空
  if (newChildren.length === 1) {
    // unwrap: 返回唯一的子节点
    return { ...newChildren[0], size: root.size };
  }

  // 重新分配大小
  const totalSize = newChildren.reduce((sum, c) => sum + (c.size || 50), 0);
  const redistributed = newChildren.map((c) => ({
    ...c,
    size: ((c.size || 50) / totalSize) * 100,
  }));

  return { ...root, children: redistributed };
}

const SplitTerminal = forwardRef<SplitTerminalHandle, SplitTerminalProps>(
  (
    {
      tabId,
      tabType,
      sshConfig,
      activationKey,
      wsUrl,
      sshWsUrl,
      terminalSendInputMap,
      lastFocusedSendInput,
      onSSHConnected,
      onSSHDisconnected,
      onSSHConnectionError,
      onFirstInput,
      bgEnabled,
    },
    ref
  ) => {
    const initialTerminalId = useRef(uuidv4());
    const [splitTree, setSplitTree] = useState<SplitNode>(() =>
      createTerminalNode(initialTerminalId.current)
    );
    const [focusedTerminalId, setFocusedTerminalId] = useState(initialTerminalId.current);
    const terminalConfigsRef = useRef<Map<string, TabTerminal>>(new Map());

    // 初始化终端配置
    useEffect(() => {
      terminalConfigsRef.current.set(initialTerminalId.current, {
        id: initialTerminalId.current,
        type: tabType,
        sshConfig,
      });
    }, [tabType, sshConfig]);

    // 注册终端的 sendInput
    const handleTerminalReady = useCallback(
      (terminalId: string, sendInput: (data: string) => void) => {
        terminalSendInputMap.current.set(terminalId, sendInput);
        if (terminalId === focusedTerminalId) {
          lastFocusedSendInput.current = sendInput;
        }
      },
      [focusedTerminalId, terminalSendInputMap, lastFocusedSendInput]
    );

    // 焦点切换时更新 lastFocusedSendInput
    useEffect(() => {
      const sendInput = terminalSendInputMap.current.get(focusedTerminalId);
      if (sendInput) {
        lastFocusedSendInput.current = sendInput;
      }
    }, [focusedTerminalId, terminalSendInputMap, lastFocusedSendInput]);

    // 获取下一个 tabType（用于新建分屏）
    const getNextTabType = useCallback((): 'local' | 'ssh' => {
      return tabType;
    }, [tabType]);

    // 分屏操作
    const doSplit = useCallback(
      (direction: 'horizontal' | 'vertical') => {
        const newTerminalId = uuidv4();
        const config: TabTerminal = {
          id: newTerminalId,
          type: getNextTabType(),
          sshConfig: sshConfig,
        };
        terminalConfigsRef.current.set(newTerminalId, config);

        setSplitTree((prev) => {
          const path = findPath(prev, focusedTerminalId);
          if (!path || path.length === 0) return prev;

          const targetNode = path[path.length - 1];
          const parentSplit = path.length >= 2 ? path[path.length - 2] : null;

          const newNode = createTerminalNode(newTerminalId);

          if (!parentSplit) {
            // 根节点是 terminal，需要包装
            return {
              id: uuidv4(),
              type: 'split',
              direction,
              children: [{ ...targetNode, size: 50 }, { ...newNode, size: 50 }],
              size: 100,
            };
          }

          // 在父 split 中替换 targetNode 为新的 split
          const replaceInTree = (node: SplitNode): SplitNode => {
            if (node.id === parentSplit.id) {
              const newChildren = node.children!.map((child) => {
                if (child.id === targetNode.id) {
                  return {
                    id: uuidv4(),
                    type: 'split' as const,
                    direction,
                    children: [
                      { ...child, size: 50 },
                      { ...newNode, size: 50 },
                    ],
                    size: child.size,
                  };
                }
                return child;
              });
              return { ...node, children: newChildren };
            }
            if (node.children) {
              return { ...node, children: node.children.map(replaceInTree) };
            }
            return node;
          };

          return replaceInTree(prev);
        });

        setFocusedTerminalId(newTerminalId);
      },
      [focusedTerminalId, getNextTabType, sshConfig]
    );

    // 关闭当前焦点面板
    const closeFocusedPane = useCallback((): boolean => {
      const terminals = collectTerminalNodes(splitTree);
      if (terminals.length <= 1) return false;

      const terminalIdToRemove = focusedTerminalId;

      // 清理
      terminalConfigsRef.current.delete(terminalIdToRemove);
      terminalSendInputMap.current.delete(terminalIdToRemove);

      // 选择新的焦点
      const currentIndex = terminals.findIndex((t) => t.terminalId === terminalIdToRemove);
      const nextTerminal =
        terminals[currentIndex + 1] || terminals[currentIndex - 1] || terminals[0];
      const nextFocusId =
        nextTerminal.terminalId === terminalIdToRemove
          ? terminals.find((t) => t.terminalId !== terminalIdToRemove)?.terminalId || ''
          : nextTerminal.terminalId || '';

      const newTree = removeTerminalNode(splitTree, terminalIdToRemove);
      setSplitTree(newTree);
      setFocusedTerminalId(nextFocusId);

      return true;
    }, [splitTree, focusedTerminalId, terminalSendInputMap]);

    // 焦点移动
    const moveFocus = useCallback(
      (direction: 'left' | 'right' | 'up' | 'down') => {
        const nextId = getAdjacentTerminal(splitTree, focusedTerminalId, direction);
        if (nextId) {
          setFocusedTerminalId(nextId);
        }
      },
      [splitTree, focusedTerminalId]
    );

    // 暴露方法
    useImperativeHandle(
      ref,
      () => ({
        splitHorizontal: () => doSplit('horizontal'),
        splitVertical: () => doSplit('vertical'),
        closeFocused: closeFocusedPane,
        moveFocusLeft: () => moveFocus('left'),
        moveFocusRight: () => moveFocus('right'),
        moveFocusUp: () => moveFocus('up'),
        moveFocusDown: () => moveFocus('down'),
        getTerminalIds: () => {
          const nodes = collectTerminalNodes(splitTree);
          return nodes.map((n) => n.terminalId || '');
        },
        getFocusedTerminalId: () => focusedTerminalId,
      }),
      [doSplit, closeFocusedPane, moveFocus, splitTree, focusedTerminalId]
    );

    // 终端退出处理
    const handleTerminalExit = useCallback(
      (terminalId: string) => {
        // 如果只剩一个终端，不自动关闭
        const terminals = collectTerminalNodes(splitTree);
        if (terminals.length <= 1) return;
        // 可以选择自动关闭退出的分屏
        // closeFocusedPane 逻辑类似，但针对特定 terminalId
      },
      [splitTree]
    );

    // 清理：组件卸载时清理所有终端
    useEffect(() => {
      return () => {
        const terminals = collectTerminalNodes(splitTree);
        terminals.forEach((t) => {
          if (t.terminalId) {
            terminalSendInputMap.current.delete(t.terminalId);
            terminalConfigsRef.current.delete(t.terminalId);
          }
        });
      };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // 渲染终端组件
    const renderTerminal = (terminalId: string, config: TabTerminal) => {
      const isActive = focusedTerminalId === terminalId;
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            outline: isActive ? '2px solid var(--color-primary, #e94560)' : 'none',
            outlineOffset: '-2px',
            transition: 'outline 0.15s',
          }}
          onClick={() => setFocusedTerminalId(terminalId)}
          onFocus={() => setFocusedTerminalId(terminalId)}
          tabIndex={-1}
        >
          {config.type === 'local' ? (
            <TerminalComponent
              id={config.id}
              wsUrl={wsUrl}
              activationKey={activationKey}
              onReady={(sendInput) => handleTerminalReady(terminalId, sendInput)}
              onExit={() => handleTerminalExit(terminalId)}
              onFirstInput={onFirstInput}
              bgEnabled={bgEnabled}
            />
          ) : config.sshConfig ? (
            <SSHTerminal
              id={config.id}
              wsUrl={sshWsUrl}
              activationKey={activationKey}
              config={config.sshConfig}
              onReady={(sendInput) => handleTerminalReady(terminalId, sendInput)}
              onConnected={(sessionId) => {
                onSSHConnected?.(sessionId, config.sshConfig!);
              }}
              onExit={(sessionId) => {
                onSSHDisconnected?.(sessionId);
                handleTerminalExit(terminalId);
              }}
              onError={(message) => {
                onSSHConnectionError?.(terminalId, config.sshConfig!, message);
              }}
              bgEnabled={bgEnabled}
            />
          ) : null}
        </div>
      );
    };

    // 递归渲染分屏树
    const renderSplitTree = (node: SplitNode): React.ReactNode => {
      if (node.type === 'terminal') {
        const config = terminalConfigsRef.current.get(node.terminalId || '');
        if (!config) return null;
        return renderTerminal(node.terminalId!, config);
      }

      if (!node.children || node.children.length === 0) return null;

      if (node.children.length === 1) {
        return renderSplitTree(node.children[0]);
      }

      const sizes = node.children.map((c) => c.size || 50);

      return (
        <SplitPane
          direction={node.direction || 'horizontal'}
          sizes={sizes}
          onResize={(newSizes) => {
            setSplitTree((prev) => {
              const updateSizes = (n: SplitNode): SplitNode => {
                if (n.id === node.id) {
                  return {
                    ...n,
                    children: n.children!.map((child, i) => ({
                      ...child,
                      size: newSizes[i],
                    })),
                  };
                }
                if (n.children) {
                  return { ...n, children: n.children.map(updateSizes) };
                }
                return n;
              };
              return updateSizes(prev);
            });
          }}
        >
          {node.children.map((child) => (
            <React.Fragment key={child.id}>{renderSplitTree(child)}</React.Fragment>
          ))}
        </SplitPane>
      );
    };

    return (
      <div
        style={{ width: '100%', height: '100%', position: 'relative' }}
        className="split-terminal-container"
      >
        {renderSplitTree(splitTree)}
      </div>
    );
  }
);

SplitTerminal.displayName = 'SplitTerminal';

export default SplitTerminal;
