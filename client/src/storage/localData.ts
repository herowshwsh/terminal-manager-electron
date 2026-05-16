export interface ConnectionHistory {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  privateKeyPath: string;
  password?: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface CommandItem {
  id: string;
  name: string;
  command: string;
  description: string;
  tags: string[];
  createdAt: string;
}

export interface SnippetItem {
  id: string;
  name: string;
  command: string;
  description: string;
  category: string;
  isPreset: boolean;
  isFavorite: boolean;
  createdAt: string;
}

export interface CommandHistoryEntry {
  id: string;
  command: string;
  timestamp: string;
  exitCode: number | null;
  output: string;
}

export interface BackgroundItem {
  id: string;
  name: string;
  url: string;
  type: 'url' | 'upload';
  createdAt: string;
}

const STORAGE_KEYS = {
  connections: 'terminal-manager:connections',
  commands: 'terminal-manager:commands',
  snippets: 'terminal-manager:snippets',
  history: 'terminal-manager:history',
  backgrounds: 'terminal-manager:backgrounds',
  activeBackground: 'terminal-manager:active-background',
  bgOpacity: 'terminal-manager:bg-opacity',
  bgTerminalEnabled: 'terminal-manager:bg-terminal-enabled',
} as const;

function canUseLocalStorage() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function makeId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readStorage<T>(key: string, fallback: T): T {
  if (!canUseLocalStorage()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T) {
  if (!canUseLocalStorage()) return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function listConnections() {
  return readStorage<ConnectionHistory[]>(STORAGE_KEYS.connections, []);
}

export function upsertConnection(
  input: Omit<ConnectionHistory, 'id' | 'createdAt' | 'lastUsedAt'> & { id?: string }
) {
  const now = new Date().toISOString();
  const connections = listConnections();
  const index = connections.findIndex((item) => item.id === input.id || item.host === input.host);
  const existing = index >= 0 ? connections[index] : null;
  const nextItem: ConnectionHistory = {
    id: existing?.id || input.id || makeId(),
    name: input.name || `${input.username}@${input.host}`,
    host: input.host,
    port: input.port || 22,
    username: input.username,
    authType: input.authType || 'password',
    password: input.password || '',
    privateKeyPath: input.privateKeyPath || '',
    createdAt: existing?.createdAt || now,
    lastUsedAt: now,
  };

  const next = index >= 0
    ? [nextItem, ...connections.filter((_, itemIndex) => itemIndex !== index)]
    : [nextItem, ...connections];

  writeStorage(STORAGE_KEYS.connections, next.slice(0, 50));
  return nextItem;
}

export function removeConnection(id: string) {
  writeStorage(
    STORAGE_KEYS.connections,
    listConnections().filter((item) => item.id !== id)
  );
}

export function listCommands() {
  return readStorage<CommandItem[]>(STORAGE_KEYS.commands, []);
}

export function addCommand(input: Pick<CommandItem, 'name' | 'command' | 'description'> & { tags?: string[] }) {
  const nextItem: CommandItem = {
    id: makeId(),
    name: input.name,
    command: input.command,
    description: input.description || '',
    tags: input.tags || [],
    createdAt: new Date().toISOString(),
  };
  const next = [...listCommands(), nextItem];
  writeStorage(STORAGE_KEYS.commands, next);
  return nextItem;
}

export function removeCommand(id: string) {
  writeStorage(
    STORAGE_KEYS.commands,
    listCommands().filter((item) => item.id !== id)
  );
}

export function listSnippets() {
  return readStorage<SnippetItem[]>(STORAGE_KEYS.snippets, []);
}

export function addSnippet(input: Pick<SnippetItem, 'name' | 'command' | 'description' | 'category'> & { isFavorite?: boolean }) {
  const nextItem: SnippetItem = {
    id: makeId(),
    name: input.name,
    command: input.command,
    description: input.description || '',
    category: input.category || '自定义',
    isPreset: false,
    isFavorite: input.isFavorite || false,
    createdAt: new Date().toISOString(),
  };
  const next = [...listSnippets(), nextItem];
  writeStorage(STORAGE_KEYS.snippets, next);
  return nextItem;
}

export function updateSnippet(id: string, updates: Partial<SnippetItem>) {
  const snippets = listSnippets();
  const index = snippets.findIndex((item) => item.id === id);
  if (index === -1) return null;

  const nextItem: SnippetItem = {
    ...snippets[index],
    ...updates,
    id: snippets[index].id,
    createdAt: snippets[index].createdAt,
  };

  snippets[index] = nextItem;
  writeStorage(STORAGE_KEYS.snippets, snippets);
  return nextItem;
}

export function removeSnippet(id: string) {
  writeStorage(
    STORAGE_KEYS.snippets,
    listSnippets().filter((item) => item.id !== id)
  );
}

export function importSnippets(items: Array<Partial<SnippetItem>>) {
  const imported = items.map((item) => ({
    id: makeId(),
    name: item.name || '未命名片段',
    command: item.command || '',
    description: item.description || '',
    category: item.category || '自定义',
    isPreset: false,
    isFavorite: item.isFavorite || false,
    createdAt: new Date().toISOString(),
  }));
  const merged = [...listSnippets(), ...imported];
  writeStorage(STORAGE_KEYS.snippets, merged);
  return { imported, total: merged.length };
}

export function listHistory() {
  return readStorage<CommandHistoryEntry[]>(STORAGE_KEYS.history, []);
}

export function addHistoryEntry(input: Pick<CommandHistoryEntry, 'command'> & Partial<CommandHistoryEntry>) {
  const nextItem: CommandHistoryEntry = {
    id: input.id || makeId(),
    command: input.command,
    timestamp: input.timestamp || new Date().toISOString(),
    exitCode: input.exitCode ?? null,
    output: input.output?.slice(0, 5000) || '',
  };
  const next = [nextItem, ...listHistory()].slice(0, 500);
  writeStorage(STORAGE_KEYS.history, next);
  return nextItem;
}

export function clearHistory() {
  writeStorage(STORAGE_KEYS.history, []);
}

// ==================== 背景图片管理 ====================
export function listBackgrounds() {
  return readStorage<BackgroundItem[]>(STORAGE_KEYS.backgrounds, []);
}

export function addBackground(input: Pick<BackgroundItem, 'name' | 'url' | 'type'>) {
  const nextItem: BackgroundItem = {
    id: makeId(),
    name: input.name,
    url: input.url,
    type: input.type,
    createdAt: new Date().toISOString(),
  };
  const next = [nextItem, ...listBackgrounds()];
  writeStorage(STORAGE_KEYS.backgrounds, next);
  return nextItem;
}

export function removeBackground(id: string) {
  const current = getActiveBackground();
  if (current === id) {
    writeStorage(STORAGE_KEYS.activeBackground, null);
  }
  writeStorage(
    STORAGE_KEYS.backgrounds,
    listBackgrounds().filter((item) => item.id !== id)
  );
}

export function getActiveBackground() {
  return readStorage<string | null>(STORAGE_KEYS.activeBackground, null);
}

export function setActiveBackground(id: string | null) {
  writeStorage(STORAGE_KEYS.activeBackground, id);
}

export function getBgOpacity() {
  return readStorage<number>(STORAGE_KEYS.bgOpacity, 15);
}

export function setBgOpacity(value: number) {
  writeStorage(STORAGE_KEYS.bgOpacity, Math.max(0, Math.min(100, value)));
}

export function getBgTerminalEnabled() {
  return readStorage<boolean>(STORAGE_KEYS.bgTerminalEnabled, false);
}

export function setBgTerminalEnabled(value: boolean) {
  writeStorage(STORAGE_KEYS.bgTerminalEnabled, value);
}
