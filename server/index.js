const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const pty = require('node-pty');
const cors = require('cors');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const { Client: SSHClient } = require('ssh2');
const appConfig = require('../config/app-config.json');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

app.use(cors());
app.use(express.json());

const clientDistDir = process.env.CLIENT_DIST_DIR
  ? path.resolve(process.env.CLIENT_DIST_DIR)
  : path.join(__dirname, '../client/dist');

// 确保上传目录存在
const uploadsDir = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// multer 配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    cb(null, name);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpg|jpeg|png|gif|bmp|webp|svg|ico|tiff|pdf|txt|md|json|csv|xml|yaml|yml|sh|py|js|ts|tsx|jsx|html|css|zip|tar|gz)$/i;
    if (allowed.test(path.extname(file.originalname))) {
      cb(null, true);
    } else {
      cb(new Error('不支持的文件类型'));
    }
  }
});

function isSftpDirMode(mode = 0) {
  return (mode & 0o170000) === 0o040000;
}

function isMissingSftpPathError(err) {
  const message = String(err?.message || '');
  return err?.code === 2
    || err?.code === 'ENOENT'
    || message.includes('ENOENT')
    || message.includes('No such file');
}

const SFTP_OPERATION_TIMEOUT_MS = 120000;
const SSH_COMMAND_TIMEOUT_MS = 10 * 60 * 1000;
const transferTasks = new Map();

function makeTransferTask(direction, totalItems) {
  const now = new Date().toISOString();
  return {
    id: uuidv4(),
    direction,
    status: 'running',
    totalItems,
    completedItems: 0,
    totalFiles: 0,
    completedFiles: 0,
    totalBytes: 0,
    transferredBytes: 0,
    percent: 0,
    currentItem: '',
    currentStep: '准备传输...',
    error: '',
    cancelRequested: false,
    createdAt: now,
    startedAt: now,
    finishedAt: '',
  };
}

function publicTransferTask(task) {
  return {
    id: task.id,
    direction: task.direction,
    status: task.status,
    totalItems: task.totalItems,
    completedItems: task.completedItems,
    totalFiles: task.totalFiles,
    completedFiles: task.completedFiles,
    totalBytes: task.totalBytes,
    transferredBytes: task.transferredBytes,
    percent: task.percent,
    currentItem: task.currentItem,
    currentStep: task.currentStep,
    error: task.error,
    cancelRequested: task.cancelRequested,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
  };
}

function updateTransferPercent(task) {
  if (task.status === 'completed') {
    task.percent = 100;
    return;
  }
  if (task.totalBytes > 0) {
    task.percent = Math.min(99, Math.round((task.transferredBytes / task.totalBytes) * 100));
  } else if (task.totalFiles > 0) {
    task.percent = Math.min(99, Math.round((task.completedFiles / task.totalFiles) * 100));
  } else {
    task.percent = 0;
  }
}

function assertTransferNotCanceled(task) {
  if (task.cancelRequested || task.status === 'canceled') {
    const err = new Error('传输已取消');
    err.code = 'TRANSFER_CANCELED';
    throw err;
  }
}

function withSftpTimeout(promise, operation, targetPath) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${operation} 超时: ${targetPath}`));
    }, SFTP_OPERATION_TIMEOUT_MS);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function sftpStatAsync(sftp, remotePath) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    sftp.stat(remotePath, (err, stats) => {
      if (err) reject(err);
      else resolve(stats);
    });
  }), '获取远程路径信息', remotePath);
}

function sftpReaddirAsync(sftp, remotePath) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    sftp.readdir(remotePath, (err, list) => {
      if (err) reject(err);
      else resolve(list);
    });
  }), '读取远程目录', remotePath);
}

function sftpMkdirAsync(sftp, remotePath) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    sftp.mkdir(remotePath, (err) => {
      if (err) reject(err);
      else resolve();
    });
  }), '创建远程目录', remotePath);
}

function sftpUnlinkAsync(sftp, remotePath) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    sftp.unlink(remotePath, (err) => {
      if (err) reject(err);
      else resolve();
    });
  }), '删除远程文件', remotePath);
}

function sftpRmdirAsync(sftp, remotePath) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    sftp.rmdir(remotePath, (err) => {
      if (err) reject(err);
      else resolve();
    });
  }), '删除远程目录', remotePath);
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function validateRemoteDeletePath(remotePath) {
  const normalized = path.posix.normalize(String(remotePath || ''));
  if (!normalized || normalized === '/' || normalized === '.' || normalized === '..') {
    throw new Error('拒绝删除危险路径');
  }
  return normalized;
}

function sshExecAsync(ssh, command) {
  return new Promise((resolve, reject) => {
    let finished = false;
    let exitCode = null;
    let exitSignal = null;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      reject(new Error(`远程命令超时: ${command.slice(0, 120)}`));
    }, SSH_COMMAND_TIMEOUT_MS);

    const settle = (code, signal, stderr) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `命令退出码 ${code ?? signal ?? 'unknown'}`));
      }
    };

    ssh.exec(command, (err, stream) => {
      if (err) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        reject(err);
        return;
      }

      let stderr = '';
      stream.on('data', () => {});
      stream.stderr.on('data', (data) => { stderr += data.toString(); });
      stream.on('exit', (code, signal) => {
        exitCode = code;
        exitSignal = signal;
        settle(code, signal, stderr);
      });
      stream.on('close', (code) => {
        settle(code ?? exitCode, exitSignal, stderr);
      });
    });
  });
}

function runLocalCommand(command, args) {
  const { spawn } = require('child_process');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `${command} 退出码 ${code}`));
      }
    });
  });
}

function copyDirectoryContents(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir)) {
    fs.cpSync(
      path.join(sourceDir, entry),
      path.join(targetDir, entry),
      { recursive: true, force: true }
    );
  }
}

function makeLocalPtyOptions(data = {}) {
  return {
    name: 'xterm-256color',
    cols: data.cols || 80,
    rows: data.rows || 24,
    cwd: data.cwd || process.env.HOME,
    env: {
      ...process.env,
      TERM: 'xterm-256color',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      LC_CTYPE: 'en_US.UTF-8',
    },
    // The packaged Windows build only ships winpty-native bindings today.
    useConpty: process.platform === 'win32' ? false : undefined,
  };
}

function sftpFastPutAsync(sftp, localPath, remotePath, task = null) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    const stats = fs.statSync(localPath);
    if (stats.isDirectory()) {
      reject(new Error(`本地路径是目录，不能按文件上传: ${localPath}`));
      return;
    }

    const baseBytes = task ? task.transferredBytes : 0;
    sftp.fastPut(localPath, remotePath, {
      step: (transferred) => {
        if (!task || task.cancelRequested || task.status === 'canceled') return;
        task.transferredBytes = Math.max(task.transferredBytes, baseBytes + transferred);
        updateTransferPercent(task);
      },
    }, (err) => {
      if (err) reject(err);
      else {
        if (task && !task.cancelRequested && task.status !== 'canceled') {
          task.transferredBytes = Math.max(task.transferredBytes, baseBytes + stats.size);
          updateTransferPercent(task);
        }
        resolve();
      }
    });
  }), '上传远程文件', remotePath);
}

function sftpFastGetAsync(sftp, remotePath, localPath, task = null) {
  return withSftpTimeout(new Promise((resolve, reject) => {
    const baseBytes = task ? task.transferredBytes : 0;
    sftp.fastGet(remotePath, localPath, {
      step: (transferred) => {
        if (!task || task.cancelRequested || task.status === 'canceled') return;
        task.transferredBytes = Math.max(task.transferredBytes, baseBytes + transferred);
        updateTransferPercent(task);
      },
    }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  }), '下载远程文件', remotePath);
}

async function ensureRemoteDir(sftp, remotePath) {
  const normalized = path.posix.normalize(remotePath || '/');
  if (normalized === '/' || normalized === '.') return;

  try {
    const stats = await sftpStatAsync(sftp, normalized);
    if (!isSftpDirMode(stats.mode)) {
      throw new Error(`远程路径不是目录: ${normalized}`);
    }
    return;
  } catch (err) {
    if (!isMissingSftpPathError(err)) {
      throw err;
    }
  }

  const parentDir = path.posix.dirname(normalized);
  if (parentDir && parentDir !== normalized) {
    await ensureRemoteDir(sftp, parentDir);
  }

  try {
    await sftpMkdirAsync(sftp, normalized);
  } catch (err) {
    if (!String(err.message || '').includes('Failure')) {
      throw err;
    }
    const stats = await sftpStatAsync(sftp, normalized);
    if (!isSftpDirMode(stats.mode)) {
      throw err;
    }
  }
}

async function copyLocalToRemote(sftp, localSourcePath, remoteTargetPath) {
  const stats = fs.statSync(localSourcePath);

  if (stats.isDirectory()) {
    await ensureRemoteDir(sftp, remoteTargetPath);
    for (const entry of fs.readdirSync(localSourcePath)) {
      await copyLocalToRemote(
        sftp,
        path.join(localSourcePath, entry),
        path.posix.join(remoteTargetPath, entry)
      );
    }
    return;
  }

  try {
    const remoteStats = await sftpStatAsync(sftp, remoteTargetPath);
    if (isSftpDirMode(remoteStats.mode)) {
      remoteTargetPath = path.posix.join(remoteTargetPath, path.basename(localSourcePath));
    }
  } catch (err) {
    if (!isMissingSftpPathError(err)) {
      throw err;
    }
  }

  await ensureRemoteDir(sftp, path.posix.dirname(remoteTargetPath));
  await sftpFastPutAsync(sftp, localSourcePath, remoteTargetPath);
}

function collectLocalTransferEntries(localSourcePath, remoteTargetPath, entries, task) {
  assertTransferNotCanceled(task);
  const stats = fs.statSync(localSourcePath);

  if (stats.isDirectory()) {
    entries.push({ type: 'dir', localPath: localSourcePath, remotePath: remoteTargetPath, size: 0 });
    for (const entry of fs.readdirSync(localSourcePath)) {
      collectLocalTransferEntries(
        path.join(localSourcePath, entry),
        path.posix.join(remoteTargetPath, entry),
        entries,
        task
      );
    }
    return;
  }

  entries.push({ type: 'file', localPath: localSourcePath, remotePath: remoteTargetPath, size: stats.size });
}

async function collectRemoteTransferEntries(sftp, remoteSourcePath, localTargetPath, entries, task) {
  assertTransferNotCanceled(task);
  const stats = await sftpStatAsync(sftp, remoteSourcePath);

  if (isSftpDirMode(stats.mode)) {
    entries.push({ type: 'dir', remotePath: remoteSourcePath, localPath: localTargetPath, size: 0 });
    const children = await sftpReaddirAsync(sftp, remoteSourcePath);
    for (const child of children) {
      await collectRemoteTransferEntries(
        sftp,
        path.posix.join(remoteSourcePath, child.filename),
        path.join(localTargetPath, child.filename),
        entries,
        task
      );
    }
    return;
  }

  entries.push({ type: 'file', remotePath: remoteSourcePath, localPath: localTargetPath, size: stats.size || 0 });
}

async function runLocalToRemoteTask(task, session, items) {
  try {
    task.currentStep = '准备上传...';

    for (const item of items) {
      assertTransferNotCanceled(task);
      const safeLocal = safeLocalPath(item.localPath);
      if (!safeLocal) throw new Error(`访问被拒绝: ${item.localPath}`);
      if (!fs.existsSync(safeLocal)) throw new Error(`本地文件不存在: ${item.localPath}`);
      if (!item.remotePath) throw new Error('请指定远程目标路径');

      const stats = fs.statSync(safeLocal);
      if (stats.isDirectory()) {
        await uploadDirectoryByArchive(task, session, safeLocal, item.remotePath);
        continue;
      }

      task.totalFiles += 1;
      task.totalBytes += stats.size;
      updateTransferPercent(task);

      let remoteFilePath = item.remotePath;
      try {
        const remoteStats = await sftpStatAsync(session.sftp, remoteFilePath);
        if (isSftpDirMode(remoteStats.mode)) {
          remoteFilePath = path.posix.join(remoteFilePath, path.basename(safeLocal));
        }
      } catch (err) {
        if (!isMissingSftpPathError(err)) throw err;
      }

      task.currentItem = remoteFilePath;
      task.currentStep = `上传: ${path.basename(safeLocal)}`;
      const remoteParentPath = path.posix.dirname(remoteFilePath);
      const remoteTempPath = path.posix.join(
        remoteParentPath,
        `.terminal-manager-upload-${uuidv4()}-${path.posix.basename(remoteFilePath)}.tmp`
      );
      try {
        await ensureRemoteDir(session.sftp, remoteParentPath);
        await sftpFastPutAsync(session.sftp, safeLocal, remoteTempPath, task);
        assertTransferNotCanceled(task);

        task.currentStep = `写入目标文件: ${path.basename(safeLocal)}`;
        await sshExecAsync(session.ssh, `mv -f -- ${shellQuote(remoteTempPath)} ${shellQuote(remoteFilePath)}`);
      } finally {
        try { await sshExecAsync(session.ssh, `rm -f -- ${shellQuote(remoteTempPath)}`); } catch {}
      }
      task.transferredBytes = Math.max(task.transferredBytes, task.totalBytes);
      task.completedFiles++;
      task.completedItems++;
      updateTransferPercent(task);
    }

    task.completedItems = task.totalItems;
    task.status = 'completed';
    task.transferredBytes = Math.max(task.transferredBytes, task.totalBytes);
    task.percent = 100;
    task.currentStep = '传输完成';
  } catch (err) {
    if (err.code === 'TRANSFER_CANCELED') {
      task.status = 'canceled';
      task.currentStep = '已取消';
    } else {
      task.status = 'failed';
      task.error = err.message;
      task.currentStep = '传输失败';
    }
  } finally {
    task.finishedAt = new Date().toISOString();
  }
}

async function runRemoteToLocalTask(task, session, items) {
  try {
    task.currentStep = '准备下载...';

    for (const item of items) {
      assertTransferNotCanceled(task);
      const safeDir = safeLocalPath(item.localDir);
      if (!safeDir) throw new Error(`访问被拒绝: ${item.localDir}`);
      if (!item.remotePath) throw new Error('请指定远程文件路径');

      const stats = await sftpStatAsync(session.sftp, item.remotePath);
      if (isSftpDirMode(stats.mode)) {
        await downloadDirectoryByArchive(task, session, item.remotePath, safeDir);
        continue;
      }

      task.totalFiles += 1;
      task.totalBytes += stats.size || 0;
      updateTransferPercent(task);

      let localFilePath = path.join(safeDir, path.basename(item.remotePath));
      if (fs.existsSync(localFilePath) && fs.statSync(localFilePath).isDirectory()) {
        localFilePath = path.join(localFilePath, path.basename(item.remotePath));
      }

      task.currentItem = localFilePath;
      task.currentStep = `下载: ${path.basename(item.remotePath)}`;
      const localTempPath = makeTransferTempFilePath('download', path.basename(localFilePath));
      try {
        await sftpFastGetAsync(session.sftp, item.remotePath, localTempPath, task);
        assertTransferNotCanceled(task);

        task.currentStep = `写入目标文件: ${path.basename(item.remotePath)}`;
        fs.mkdirSync(path.dirname(localFilePath), { recursive: true });
        fs.renameSync(localTempPath, localFilePath);
      } finally {
        try { fs.unlinkSync(localTempPath); } catch {}
      }
      task.completedFiles++;
      task.completedItems++;
      updateTransferPercent(task);
    }

    task.completedItems = task.totalItems;
    task.status = 'completed';
    task.percent = 100;
    task.currentStep = '传输完成';
  } catch (err) {
    if (err.code === 'TRANSFER_CANCELED') {
      task.status = 'canceled';
      task.currentStep = '已取消';
    } else {
      task.status = 'failed';
      task.error = err.message;
      task.currentStep = '传输失败';
    }
  } finally {
    task.finishedAt = new Date().toISOString();
  }
}

async function copyRemoteToLocal(sftp, remoteSourcePath, localTargetPath) {
  const stats = await sftpStatAsync(sftp, remoteSourcePath);

  if (isSftpDirMode(stats.mode)) {
    fs.mkdirSync(localTargetPath, { recursive: true });
    const entries = await sftpReaddirAsync(sftp, remoteSourcePath);

    for (const entry of entries) {
      await copyRemoteToLocal(
        sftp,
        path.posix.join(remoteSourcePath, entry.filename),
        path.join(localTargetPath, entry.filename)
      );
    }
    return;
  }

  fs.mkdirSync(path.dirname(localTargetPath), { recursive: true });
  await sftpFastGetAsync(sftp, remoteSourcePath, localTargetPath);
}

function makeTransferArchivePath(prefix) {
  return path.join(uploadsDir, `${prefix}-${Date.now()}-${uuidv4()}.tar.gz`);
}

function makeTransferTempFilePath(prefix, filename) {
  return path.join(uploadsDir, `${prefix}-${Date.now()}-${uuidv4()}-${path.basename(filename)}`);
}

async function uploadDirectoryByArchive(task, session, localDirPath, remoteTargetPath) {
  const archivePath = makeTransferArchivePath('upload');
  const remoteArchivePath = path.posix.join('/tmp', path.basename(archivePath));
  const remoteExtractPath = path.posix.join('/tmp', `terminal-manager-upload-${uuidv4()}`);
  const parentDir = path.dirname(localDirPath);
  const dirName = path.basename(localDirPath);
  const extractedDirPath = path.posix.join(remoteExtractPath, dirName);

  try {
    task.currentStep = `本地打包: ${dirName}`;
    task.currentItem = localDirPath;
    await runLocalCommand('tar', ['-czf', archivePath, '-C', parentDir, dirName]);
    assertTransferNotCanceled(task);

    const archiveSize = fs.statSync(archivePath).size;
    task.totalFiles += 1;
    task.totalBytes += archiveSize;
    updateTransferPercent(task);

    task.currentStep = `上传压缩包: ${dirName}`;
    task.currentItem = remoteArchivePath;
    await sftpFastPutAsync(session.sftp, archivePath, remoteArchivePath, task);
    assertTransferNotCanceled(task);

    task.currentStep = `远程解包: ${remoteTargetPath}`;
    await sshExecAsync(
      session.ssh,
      `rm -rf -- ${shellQuote(remoteExtractPath)} && mkdir -p -- ${shellQuote(remoteExtractPath)} && tar -xzf ${shellQuote(remoteArchivePath)} -C ${shellQuote(remoteExtractPath)}`
    );
    assertTransferNotCanceled(task);

    task.currentStep = `写入目标目录: ${remoteTargetPath}`;
    await sshExecAsync(
      session.ssh,
      `mkdir -p -- ${shellQuote(remoteTargetPath)} && cp -a -- ${shellQuote(extractedDirPath)}/. ${shellQuote(remoteTargetPath)}/`
    );

    task.completedFiles++;
    task.completedItems++;
    task.transferredBytes = Math.max(task.transferredBytes, task.totalBytes);
    updateTransferPercent(task);
  } finally {
    try { fs.unlinkSync(archivePath); } catch {}
    try { await sshExecAsync(session.ssh, `rm -f -- ${shellQuote(remoteArchivePath)} && rm -rf -- ${shellQuote(remoteExtractPath)}`); } catch {}
  }
}

async function downloadDirectoryByArchive(task, session, remoteDirPath, localDirPath) {
  const archivePath = makeTransferArchivePath('download');
  const localExtractPath = path.join(uploadsDir, `terminal-manager-download-${uuidv4()}`);
  const remoteArchivePath = path.posix.join('/tmp', path.basename(archivePath));
  const remoteParentPath = path.posix.dirname(remoteDirPath);
  const remoteDirName = path.posix.basename(remoteDirPath);
  const extractedDirPath = path.join(localExtractPath, remoteDirName);
  const localTargetPath = path.join(localDirPath, remoteDirName);

  try {
    task.currentStep = `远程打包: ${remoteDirPath}`;
    task.currentItem = remoteDirPath;
    await sshExecAsync(
      session.ssh,
      `tar -czf ${shellQuote(remoteArchivePath)} -C ${shellQuote(remoteParentPath)} -- ${shellQuote(remoteDirName)}`
    );
    assertTransferNotCanceled(task);

    const remoteArchiveStats = await sftpStatAsync(session.sftp, remoteArchivePath);
    task.totalFiles += 1;
    task.totalBytes += remoteArchiveStats.size || 0;
    updateTransferPercent(task);

    task.currentStep = `下载压缩包: ${remoteDirName}`;
    task.currentItem = archivePath;
    await sftpFastGetAsync(session.sftp, remoteArchivePath, archivePath, task);
    assertTransferNotCanceled(task);

    task.currentStep = `本地解包: ${remoteDirName}`;
    fs.mkdirSync(localExtractPath, { recursive: true });
    await runLocalCommand('tar', ['-xzf', archivePath, '-C', localExtractPath]);
    assertTransferNotCanceled(task);

    task.currentStep = `写入目标目录: ${localTargetPath}`;
    copyDirectoryContents(extractedDirPath, localTargetPath);

    task.completedFiles++;
    task.completedItems++;
    updateTransferPercent(task);
  } finally {
    try { fs.unlinkSync(archivePath); } catch {}
    try { fs.rmSync(localExtractPath, { recursive: true, force: true }); } catch {}
    try { await sshExecAsync(session.ssh, `rm -f -- ${shellQuote(remoteArchivePath)}`); } catch {}
  }
}

async function deleteRemotePathRecursive(sftp, remotePath) {
  const safeRemotePath = validateRemoteDeletePath(remotePath);
  const stats = await sftpStatAsync(sftp, safeRemotePath);

  if (!isSftpDirMode(stats.mode)) {
    await sftpUnlinkAsync(sftp, safeRemotePath);
    return;
  }

  const children = await sftpReaddirAsync(sftp, safeRemotePath);
  for (const child of children) {
    await deleteRemotePathRecursive(sftp, path.posix.join(safeRemotePath, child.filename));
  }
  await sftpRmdirAsync(sftp, safeRemotePath);
}

async function deleteRemotePathWithShell(ssh, remotePath) {
  const safeRemotePath = validateRemoteDeletePath(remotePath);
  await sshExecAsync(ssh, `rm -rf -- ${shellQuote(safeRemotePath)}`);
}

// 存储活跃的终端会话
const terminals = new Map();

// REST API - 文件上传
app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '没有文件' });
  }
  const fileInfo = {
    id: uuidv4(),
    originalName: req.file.originalname,
    filename: req.file.filename,
    path: req.file.path,
    size: req.file.size,
    mimetype: req.file.mimetype,
    url: `/api/uploads/${req.file.filename}`,
    uploadedAt: new Date().toISOString()
  };
  res.json(fileInfo);
});

// 提供上传文件的访问
app.use('/api/uploads', express.static(uploadsDir));

// ========== 本地文件管理 REST API ==========

// 安全：限制本地文件访问范围（用户 home 目录）
const LOCAL_ROOT = process.env.LOCAL_FILES_ROOT
  || process.env.HOME
  || process.env.USERPROFILE
  || '/tmp';

function safeLocalPath(requestedPath) {
  const resolved = path.resolve(requestedPath);
  const relative = path.relative(LOCAL_ROOT, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return null; // 越界
  }
  return resolved;
}

// 获取本地当前工作目录
app.get('/api/files/pwd', (req, res) => {
  res.json({ path: LOCAL_ROOT });
});

// 列出本地目录
app.get('/api/files/list', (req, res) => {
  const requestedPath = req.query.path || LOCAL_ROOT;
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝：路径超出允许范围' });
  }

  try {
    const entries = fs.readdirSync(safePath, { withFileTypes: true });
    const files = entries.map(entry => {
      const fullPath = path.join(safePath, entry.name);
      let stats;
      try {
        stats = fs.statSync(fullPath);
      } catch {
        stats = { size: 0, mtime: new Date(0), mode: 0 };
      }
      return {
        filename: entry.name,
        isDir: entry.isDirectory(),
        isLink: entry.isSymbolicLink(),
        attrs: {
          size: stats.size,
          mode: stats.mode || 0,
          mtime: Math.floor(stats.mtimeMs / 1000),
        },
      };
    });

    // 排序：文件夹在前，然后按名称
    files.sort((a, b) => {
      if (a.isDir && !b.isDir) return -1;
      if (!a.isDir && b.isDir) return 1;
      return a.filename.localeCompare(b.filename);
    });

    res.json({ path: safePath, files });
  } catch (e) {
    res.status(500).json({ error: `读取目录失败: ${e.message}` });
  }
});

// 上传文件到本地
app.post('/api/files/upload', upload.single('file'), (req, res) => {
  const targetDir = req.body.path || LOCAL_ROOT;
  const safePath = safeLocalPath(targetDir);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }
  if (!req.file) {
    return res.status(400).json({ error: '没有文件' });
  }

  const targetFile = path.join(safePath, req.file.originalname);
  try {
    // 从 multer 临时目录移动到目标目录
    fs.renameSync(req.file.path, targetFile);
    res.json({ success: true, filename: req.file.originalname, path: targetFile });
  } catch (e) {
    // 如果 rename 失败（跨设备），尝试复制
    try {
      fs.copyFileSync(req.file.path, targetFile);
      fs.unlinkSync(req.file.path);
      res.json({ success: true, filename: req.file.originalname, path: targetFile });
    } catch (e2) {
      res.status(500).json({ error: `上传失败: ${e2.message}` });
    }
  }
});

// 下载本地文件
app.get('/api/files/download', (req, res) => {
  const requestedPath = req.query.path;
  if (!requestedPath) {
    return res.status(400).json({ error: '请指定文件路径' });
  }
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    const stats = fs.statSync(safePath);
    if (stats.isDirectory()) {
      return res.status(400).json({ error: '不能下载目录' });
    }
    const filename = path.basename(safePath);
    res.download(safePath, filename);
  } catch (e) {
    res.status(404).json({ error: `文件不存在: ${e.message}` });
  }
});

// 删除本地文件/文件夹
app.delete('/api/files/delete', async (req, res) => {
  const requestedPath = req.query.path;
  if (!requestedPath) {
    return res.status(400).json({ error: '请指定文件路径' });
  }
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    fs.rmSync(safePath, { recursive: true, force: true });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: `删除失败: ${e.message}` });
  }
});

// 重命名本地文件/文件夹
app.post('/api/files/rename', (req, res) => {
  const { oldPath, newName } = req.body;
  if (!oldPath || !newName) {
    return res.status(400).json({ error: '请提供原路径和新名称' });
  }
  const safeOld = safeLocalPath(oldPath);
  if (!safeOld) {
    return res.status(403).json({ error: '访问被拒绝' });
  }
  const parentDir = path.dirname(safeOld);
  const safeNew = safeLocalPath(path.join(parentDir, newName));
  if (!safeNew) {
    return res.status(403).json({ error: '访问被拒绝' });
  }
  try {
    fs.renameSync(safeOld, safeNew);
    res.json({ success: true, newPath: safeNew });
  } catch (e) {
    res.status(500).json({ error: `重命名失败: ${e.message}` });
  }
});

// 创建本地文件夹
app.post('/api/files/mkdir', (req, res) => {
  const { path: requestedPath } = req.body;
  if (!requestedPath) {
    return res.status(400).json({ error: '请指定目录路径' });
  }
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    fs.mkdirSync(safePath, { recursive: true });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: `创建目录失败: ${e.message}` });
  }
});

app.post('/api/files/create-file', (req, res) => {
  const { path: requestedPath } = req.body;
  if (!requestedPath) {
    return res.status(400).json({ error: '请指定文件路径' });
  }
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    fs.closeSync(fs.openSync(safePath, 'wx'));
    res.json({ success: true, path: safePath });
  } catch (e) {
    res.status(500).json({ error: `创建文件失败: ${e.message}` });
  }
});

app.post('/api/files/copy', (req, res) => {
  const { sourcePath, targetDir } = req.body;
  const safeSource = safeLocalPath(sourcePath);
  const safeTargetDir = safeLocalPath(targetDir);
  if (!safeSource || !safeTargetDir) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    const targetPath = path.join(safeTargetDir, path.basename(safeSource));
    fs.cpSync(safeSource, targetPath, { recursive: true, errorOnExist: false });
    res.json({ success: true, path: targetPath });
  } catch (e) {
    res.status(500).json({ error: `复制失败: ${e.message}` });
  }
});

app.post('/api/files/move', (req, res) => {
  const { sourcePath, targetDir } = req.body;
  const safeSource = safeLocalPath(sourcePath);
  const safeTargetDir = safeLocalPath(targetDir);
  if (!safeSource || !safeTargetDir) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    const targetPath = path.join(safeTargetDir, path.basename(safeSource));
    fs.renameSync(safeSource, targetPath);
    res.json({ success: true, path: targetPath });
  } catch (e) {
    res.status(500).json({ error: `移动失败: ${e.message}` });
  }
});

app.get('/api/files/info', (req, res) => {
  const safePath = safeLocalPath(req.query.path);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    const stats = fs.statSync(safePath);
    res.json({
      path: safePath,
      name: path.basename(safePath),
      isDir: stats.isDirectory(),
      size: stats.size,
      mode: stats.mode,
      mtime: Math.floor(stats.mtimeMs / 1000),
      atime: Math.floor(stats.atimeMs / 1000),
      ctime: Math.floor(stats.ctimeMs / 1000),
    });
  } catch (e) {
    res.status(500).json({ error: `获取文件信息失败: ${e.message}` });
  }
});

// ========== SFTP REST API ==========

// 存储活跃的 SFTP 会话
const sftpSessions = new Map();

// 创建 SFTP 会话
app.post('/api/sftp/connect', (req, res) => {
  const { host, port = 22, username, password, privateKeyPath, sessionId } = req.body;
  const sftpSessionId = sessionId || uuidv4();

  const sshConfig = {
    host,
    port,
    username,
    readyTimeout: 10000,
  };

  // 认证方式
  if (privateKeyPath) {
    try {
      sshConfig.privateKey = fs.readFileSync(privateKeyPath);
    } catch (e) {
      return res.status(400).json({ error: `无法读取私钥文件: ${e.message}` });
    }
  } else if (password) {
    sshConfig.password = password;
  } else {
    return res.status(400).json({ error: '请提供密码或私钥路径' });
  }

  const ssh = new SSHClient();

  ssh.on('ready', () => {
    ssh.sftp((err, sftp) => {
      if (err) {
        ssh.end();
        return res.status(500).json({ error: `SFTP 初始化失败: ${err.message}` });
      }
      sftpSessions.set(sftpSessionId, { ssh, sftp, host, username });
      res.json({ sessionId: sftpSessionId, host, username });
    });
  });

  ssh.on('error', (err) => {
    res.status(500).json({ error: `SSH 连接失败: ${err.message}` });
  });

  ssh.connect(sshConfig);
});

// 浏览远程目录
app.get('/api/sftp/list', (req, res) => {
  const { sessionId, remotePath = '.' } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }

  session.sftp.readdir(remotePath, (err, list) => {
    if (err) {
      return res.status(500).json({ error: `读取目录失败: ${err.message}` });
    }

    const files = list.map(item => ({
      filename: item.filename,
      longname: item.longname,
      attrs: {
        size: item.attrs.size,
        mode: item.attrs.mode,
        atime: item.attrs.atime,
        mtime: item.attrs.mtime,
        uid: item.attrs.uid,
        gid: item.attrs.gid,
      },
      isDir: (item.attrs.mode & 0o170000) === 0o040000,
      isLink: (item.attrs.mode & 0o170000) === 0o120000,
    }));

    // 排序：文件夹在前，然后按名称
    files.sort((a, b) => {
      if (a.isDir && !b.isDir) return -1;
      if (!a.isDir && b.isDir) return 1;
      return a.filename.localeCompare(b.filename);
    });

    res.json({ path: remotePath, files });
  });
});

// 上传文件（从本地到远程）
app.post('/api/sftp/upload', upload.single('file'), (req, res) => {
  const { sessionId, remotePath } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!req.file) {
    return res.status(400).json({ error: '没有文件' });
  }

  const localPath = req.file.path;
  let remoteFilePath = remotePath || `/tmp/${req.file.originalname}`;

  (async () => {
    try {
      try {
        const remoteStats = await sftpStatAsync(session.sftp, remoteFilePath);
        if (isSftpDirMode(remoteStats.mode)) {
          remoteFilePath = path.posix.join(remoteFilePath, req.file.originalname);
        }
      } catch (err) {
        if (!isMissingSftpPathError(err)) {
          throw err;
        }
      }

      await ensureRemoteDir(session.sftp, path.posix.dirname(remoteFilePath));
      await sftpFastPutAsync(session.sftp, localPath, remoteFilePath);
      res.json({ success: true, remotePath: remoteFilePath, filename: req.file.originalname });
    } catch (err) {
      res.status(500).json({ error: `上传失败: ${err.message}` });
    } finally {
      try { fs.unlinkSync(localPath); } catch {}
    }
  })();
});

// 下载文件（从远程到本地）
app.get('/api/sftp/download', (req, res) => {
  const { sessionId, remotePath: remoteFilePath } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remoteFilePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }

  const filename = path.basename(remoteFilePath);
  const localTmpPath = path.join(uploadsDir, `sftp-${Date.now()}-${filename}`);

  session.sftp.fastGet(remoteFilePath, localTmpPath, (err) => {
    if (err) {
      return res.status(500).json({ error: `下载失败: ${err.message}` });
    }
    res.download(localTmpPath, filename, (downloadErr) => {
      // 清理临时文件
      try { fs.unlinkSync(localTmpPath); } catch {}
    });
  });
});

// 删除远程文件/文件夹
app.delete('/api/sftp/delete', async (req, res) => {
  const { sessionId, remotePath: remoteFilePath } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remoteFilePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }

  try {
    const safeRemotePath = validateRemoteDeletePath(remoteFilePath);
    await deleteRemotePathWithShell(session.ssh, safeRemotePath);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: `删除失败: ${err.message}` });
  }
});

// 重命名远程文件/文件夹
app.post('/api/sftp/rename', (req, res) => {
  const { sessionId, oldPath, newName } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!oldPath || !newName) {
    return res.status(400).json({ error: '请提供原路径和新名称' });
  }
  const parentDir = path.posix.dirname(oldPath);
  const newPath = parentDir === '/' ? `/${newName}` : `${parentDir}/${newName}`;
  session.sftp.rename(oldPath, newPath, (err) => {
    if (err) {
      return res.status(500).json({ error: `重命名失败: ${err.message}` });
    }
    res.json({ success: true, newPath });
  });
});

// 创建远程文件夹
app.post('/api/sftp/mkdir', (req, res) => {
  const { sessionId, remotePath } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程目录路径' });
  }

  session.sftp.mkdir(remotePath, (err) => {
    if (err) {
      return res.status(500).json({ error: `创建目录失败: ${err.message}` });
    }
    res.json({ success: true });
  });
});

app.post('/api/sftp/create-file', async (req, res) => {
  const { sessionId, remotePath } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }

  try {
    await sshExecAsync(session.ssh, `: > ${shellQuote(remotePath)}`);
    res.json({ success: true, path: remotePath });
  } catch (e) {
    res.status(500).json({ error: `创建文件失败: ${e.message}` });
  }
});

app.post('/api/sftp/copy', async (req, res) => {
  const { sessionId, sourcePath, targetDir } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!sourcePath || !targetDir) {
    return res.status(400).json({ error: '请提供源路径和目标目录' });
  }

  try {
    await sshExecAsync(session.ssh, `cp -a -- ${shellQuote(sourcePath)} ${shellQuote(targetDir)}/`);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: `复制失败: ${e.message}` });
  }
});

app.post('/api/sftp/move', async (req, res) => {
  const { sessionId, sourcePath, targetDir } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!sourcePath || !targetDir) {
    return res.status(400).json({ error: '请提供源路径和目标目录' });
  }

  try {
    await sshExecAsync(session.ssh, `mv -- ${shellQuote(sourcePath)} ${shellQuote(targetDir)}/`);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: `移动失败: ${e.message}` });
  }
});

app.get('/api/sftp/info', (req, res) => {
  const { sessionId, remotePath } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }

  session.sftp.stat(remotePath, (err, stats) => {
    if (err) {
      return res.status(500).json({ error: `获取文件信息失败: ${err.message}` });
    }
    res.json({
      path: remotePath,
      name: path.posix.basename(remotePath),
      isDir: isSftpDirMode(stats.mode),
      size: stats.size,
      mode: stats.mode,
      mtime: stats.mtime,
      atime: stats.atime,
      ctime: stats.mtime,
    });
  });
});

// 关闭 SFTP 会话
app.post('/api/sftp/close', (req, res) => {
  const { sessionId } = req.body;
  const session = sftpSessions.get(sessionId);
  if (session) {
    session.sftp.end();
    session.ssh.end();
    sftpSessions.delete(sessionId);
  }
  res.json({ success: true });
});

// ========== 文件传输 API ==========

app.post('/api/transfer/tasks', (req, res) => {
  const { direction, sessionId, items = [] } = req.body;
  const session = sftpSessions.get(sessionId);

  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!['local-to-remote', 'remote-to-local'].includes(direction)) {
    return res.status(400).json({ error: '无效的传输方向' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: '请选择要传输的项目' });
  }

  const task = makeTransferTask(direction, items.length);
  transferTasks.set(task.id, task);

  if (direction === 'local-to-remote') {
    setImmediate(() => runLocalToRemoteTask(task, session, items));
  } else {
    setImmediate(() => runRemoteToLocalTask(task, session, items));
  }

  res.json(publicTransferTask(task));
});

app.get('/api/transfer/tasks/:id', (req, res) => {
  const task = transferTasks.get(req.params.id);
  if (!task) {
    return res.status(404).json({ error: '传输任务不存在' });
  }

  res.json(publicTransferTask(task));
});

app.post('/api/transfer/tasks/:id/cancel', (req, res) => {
  const task = transferTasks.get(req.params.id);
  if (!task) {
    return res.status(404).json({ error: '传输任务不存在' });
  }

  if (task.status === 'running') {
    task.cancelRequested = true;
    task.status = 'canceled';
    task.currentStep = '已取消';
    task.finishedAt = new Date().toISOString();
  }

  res.json(publicTransferTask(task));
});

// 本地文件传到远程
app.post('/api/transfer/local-to-remote', async (req, res) => {
  const { sessionId, localPath, remotePath } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  const safeLocal = safeLocalPath(localPath);
  if (!safeLocal) {
    return res.status(403).json({ error: '访问被拒绝' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程目标路径' });
  }
  try {
    if (!fs.existsSync(safeLocal)) {
      return res.status(404).json({ error: '本地文件不存在' });
    }
  } catch {
    return res.status(404).json({ error: '本地文件不存在' });
  }

  try {
    const stats = fs.statSync(safeLocal);
    if (stats.isDirectory()) {
      const task = makeTransferTask('local-to-remote', 1);
      await uploadDirectoryByArchive(task, session, safeLocal, remotePath);
    } else {
      await copyLocalToRemote(session.sftp, safeLocal, remotePath);
    }
    res.json({
      success: true,
      remotePath,
      itemType: stats.isDirectory() ? 'directory' : 'file',
    });
  } catch (err) {
    res.status(500).json({ error: `传输失败: ${err.message}` });
  }
});

// 远程文件下载到本地
app.post('/api/transfer/remote-to-local', async (req, res) => {
  const { sessionId, remotePath, localDir } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }
  const safeDir = safeLocalPath(localDir);
  if (!safeDir) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  const filename = path.basename(remotePath);
  const localFilePath = path.join(safeDir, filename);

  try {
    const stats = await sftpStatAsync(session.sftp, remotePath);
    if (isSftpDirMode(stats.mode)) {
      const task = makeTransferTask('remote-to-local', 1);
      await downloadDirectoryByArchive(task, session, remotePath, safeDir);
    } else {
      await copyRemoteToLocal(session.sftp, remotePath, localFilePath);
    }
    res.json({
      success: true,
      localPath: localFilePath,
      filename,
      itemType: isSftpDirMode(stats.mode) ? 'directory' : 'file',
    });
  } catch (err) {
    res.status(500).json({ error: `传输失败: ${err.message}` });
  }
});

// ========== 远程文件编辑 API（通过 SFTP） ==========

// 读取远程文件内容
app.get('/api/sftp/read-file', (req, res) => {
  const { sessionId, remotePath } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }

  // 先获取文件信息，检查大小
  session.sftp.stat(remotePath, (statErr, stats) => {
    if (statErr) {
      return res.status(404).json({ error: `文件不存在: ${statErr.message}` });
    }
    // 限制 1MB
    if (stats.size > 1 * 1024 * 1024) {
      return res.status(400).json({ error: '文件过大（>1MB），不建议编辑' });
    }

    const chunks = [];
    const readStream = session.sftp.createReadStream(remotePath);
    readStream.on('data', (chunk) => chunks.push(chunk));
    readStream.on('error', (err) => {
      res.status(500).json({ error: `读取文件失败: ${err.message}` });
    });
    readStream.on('end', () => {
      const content = Buffer.concat(chunks).toString('utf-8');
      res.json({
        content,
        size: stats.size,
        mtime: stats.mtime,
        mode: stats.mode,
      });
    });
  });
});

// 写入远程文件内容
app.post('/api/sftp/write-file', (req, res) => {
  const { sessionId, remotePath, content } = req.body;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }
  if (content === undefined || content === null) {
    return res.status(400).json({ error: '请提供文件内容' });
  }

  const writeStream = session.sftp.createWriteStream(remotePath);
  writeStream.on('error', (err) => {
    res.status(500).json({ error: `写入文件失败: ${err.message}` });
  });
  writeStream.end(Buffer.from(content, 'utf-8'), () => {
    res.json({ success: true });
  });
});

// 获取远程文件信息
app.get('/api/sftp/file-info', (req, res) => {
  const { sessionId, remotePath } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }
  if (!remotePath) {
    return res.status(400).json({ error: '请指定远程文件路径' });
  }

  session.sftp.stat(remotePath, (err, stats) => {
    if (err) {
      return res.status(404).json({ error: `获取文件信息失败: ${err.message}` });
    }
    res.json({
      size: stats.size,
      mode: stats.mode,
      mtime: stats.mtime,
      atime: stats.atime,
      uid: stats.uid,
      gid: stats.gid,
    });
  });
});

// ========== 本地文件编辑 API ==========

// 读取本地文件内容
app.get('/api/files/read-file', (req, res) => {
  const requestedPath = req.query.path;
  if (!requestedPath) {
    return res.status(400).json({ error: '请指定文件路径' });
  }
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    const stats = fs.statSync(safePath);
    if (stats.isDirectory()) {
      return res.status(400).json({ error: '不能编辑目录' });
    }
    if (stats.size > 1 * 1024 * 1024) {
      return res.status(400).json({ error: '文件过大（>1MB），不建议编辑' });
    }
    const content = fs.readFileSync(safePath, 'utf-8');
    res.json({
      content,
      size: stats.size,
      mtime: Math.floor(stats.mtimeMs / 1000),
      mode: stats.mode,
    });
  } catch (e) {
    res.status(500).json({ error: `读取文件失败: ${e.message}` });
  }
});

// 写入本地文件内容
app.post('/api/files/write-file', (req, res) => {
  const { path: requestedPath, content } = req.body;
  if (!requestedPath) {
    return res.status(400).json({ error: '请指定文件路径' });
  }
  if (content === undefined || content === null) {
    return res.status(400).json({ error: '请提供文件内容' });
  }
  const safePath = safeLocalPath(requestedPath);
  if (!safePath) {
    return res.status(403).json({ error: '访问被拒绝' });
  }

  try {
    fs.writeFileSync(safePath, content, 'utf-8');
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: `写入文件失败: ${e.message}` });
  }
});

// 获取当前工作目录
app.get('/api/sftp/pwd', (req, res) => {
  const { sessionId } = req.query;
  const session = sftpSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'SFTP 会话不存在' });
  }

  // 通过 SSH exec 获取当前目录
  session.ssh.exec('pwd', (err, stream) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    let output = '';
    stream.on('data', (data) => { output += data.toString(); });
    stream.on('close', () => {
      res.json({ path: output.trim() });
    });
  });
});

// WebSocket - 终端会话管理
wss.on('connection', (ws) => {
  let termId = null;
  let term = null;

  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg);

      switch (data.type) {
        case 'create':
          // 创建新终端
          termId = data.id || uuidv4();
          const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || 'bash';

          const ptyOpts = makeLocalPtyOptions(data);
          ptyOpts.encoding = null; // 获取原始 Buffer，手动处理 UTF-8
          term = pty.spawn(shell, [], ptyOpts);

          terminals.set(termId, { term, ws });

          const { StringDecoder } = require('string_decoder');
          const utf8Decoder = new StringDecoder('utf8');
          term.onData((output) => {
            if (ws.readyState === WebSocket.OPEN) {
              const text = Buffer.isBuffer(output) ? utf8Decoder.write(output) : output;
              ws.send(JSON.stringify({ type: 'output', id: termId, data: text }));
            }
          });

          term.onExit(({ exitCode }) => {
            ws.send(JSON.stringify({ type: 'exit', id: termId, exitCode }));
            terminals.delete(termId);
          });

          ws.send(JSON.stringify({ type: 'created', id: termId }));
          // Some interactive shells defer their first prompt until the pty gets activity.
          setTimeout(() => {
            if (term && terminals.has(termId)) {
              term.resize(data.cols || 80, data.rows || 24);
              term.write('');
            }
          }, 30);
          break;

        case 'input':
          // 发送输入到终端
          if (term) {
            term.write(data.data);
          }
          break;

        case 'resize':
          // 调整终端大小
          if (term) {
            term.resize(data.cols, data.rows);
          }
          break;

        case 'kill':
          // 关闭终端
          if (term) {
            term.kill();
            terminals.delete(termId);
          }
          break;
      }
    } catch (e) {
      console.error('WebSocket 消息处理错误:', e);
    }
  });

  ws.on('close', () => {
    if (term) {
      term.kill();
      terminals.delete(termId);
    }
  });
});

// ========== Agent 中继处理 ==========
// 本机 agent 连接，用于远程部署时将终端重定向到本机
let agentWs = null;
const agentTerminals = new Map(); // termId -> agent ws
const browserTerminals = new Map(); // termId -> browser ws

const agentWss = new WebSocket.Server({ noServer: true });

agentWss.on('connection', (ws) => {
  if (agentWs) {
    console.log('[Agent] 已有 agent 连接，拒绝新连接');
    ws.close();
    return;
  }
  agentWs = ws;
  console.log('[Agent] 本机 agent 已连接');

  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg.toString());
      // agent 回复：output / created / exit / error → 转发给对应浏览器
      const termId = data.id || data.termId;
      const browserWs = termId ? browserTerminals.get(termId) : null;
      if (browserWs && browserWs.readyState === WebSocket.OPEN) {
        browserWs.send(JSON.stringify(data));
      }
      // agent 创建终端成功，记录映射
      if (data.type === 'created' && termId) {
        agentTerminals.set(termId, ws);
      }
      // 终端退出，清理映射
      if (data.type === 'exit' && termId) {
        agentTerminals.delete(termId);
        browserTerminals.delete(termId);
      }
    } catch (e) {
      console.error('[Agent] 消息处理错误:', e);
    }
  });

  ws.on('close', () => {
    console.log('[Agent] 本机 agent 已断开');
    agentWs = null;
    // 通知所有关联的浏览器终端
    for (const [termId, browserWs] of browserTerminals) {
      if (browserWs.readyState === WebSocket.OPEN) {
        browserWs.send(JSON.stringify({ type: 'error', data: '本机 agent 已断开连接' }));
      }
    }
    agentTerminals.clear();
    browserTerminals.clear();
  });

  ws.on('error', (err) => {
    console.error('[Agent] 连接错误:', err.message);
  });
});

// 浏览器本地终端代理（/local 路径）
// 有 agent → 转发给本机 agent；本机访问且无 agent → 允许开发模式回退到服务端 pty
const localProxyWss = new WebSocket.Server({ noServer: true });

function isLoopbackHost(host = '') {
  const hostValue = String(host);
  const hostname = hostValue.startsWith('[')
    ? hostValue.slice(1, hostValue.indexOf(']'))
    : hostValue.split(':')[0];
  return ['localhost', '127.0.0.1', '::1'].includes(hostname);
}

localProxyWss.on('connection', (ws, request) => {
  let termId = null;
  let localTerm = null; // fallback 时的服务端 pty
  let usedAgent = false;
  const allowServerFallback = process.env.LOCAL_TERMINAL_ALLOW_SERVER_FALLBACK === 'true'
    || isLoopbackHost(request.headers.host);

  ws.on('message', (msg) => {
    let data;
    try {
      data = JSON.parse(msg.toString());
    } catch (e) { return; }

    // ===== 有 agent：全部转发给 agent =====
    if (agentWs && agentWs.readyState === WebSocket.OPEN) {
      usedAgent = true;
      if (data.type === 'create') {
        termId = data.id || uuidv4();
        data.id = termId;
        browserTerminals.set(termId, ws);
        agentWs.send(JSON.stringify(data));
      } else if (data.type === 'input' || data.type === 'resize' || data.type === 'kill') {
        if (termId) {
          data.id = termId;
          agentWs.send(JSON.stringify(data));
        }
      } else if (data.type === 'close') {
        if (termId && agentWs.readyState === WebSocket.OPEN) {
          agentWs.send(JSON.stringify({ type: 'kill', id: termId }));
        }
        browserTerminals.delete(termId);
      }
      return;
    }

    if (!allowServerFallback) {
      if (data.type === 'create') {
        termId = data.id || uuidv4();
        ws.send(JSON.stringify({
          type: 'error',
          id: termId,
          data: '本机终端未连接。远程部署时需要在当前电脑运行本机 Agent：node scripts/agent.js --server ws://服务器地址:9006',
        }));
      }
      return;
    }

    // ===== 本机访问且无 agent：服务端直接开 pty（开发模式）=====
    switch (data.type) {
      case 'create': {
        termId = data.id || uuidv4();
        const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || 'bash';
        try {
          const ptyOpts = makeLocalPtyOptions(data);
          ptyOpts.encoding = null; // 获取原始 Buffer，手动处理 UTF-8
          localTerm = pty.spawn(shell, [], ptyOpts);
          terminals.set(termId, { term: localTerm, ws });
          const { StringDecoder } = require('string_decoder');
          const utf8Decoder = new StringDecoder('utf8');
          localTerm.onData((output) => {
            if (ws.readyState === WebSocket.OPEN) {
              const text = Buffer.isBuffer(output) ? utf8Decoder.write(output) : output;
              ws.send(JSON.stringify({ type: 'output', id: termId, data: text }));
            }
          });
          localTerm.onExit(({ exitCode }) => {
            ws.send(JSON.stringify({ type: 'exit', id: termId, exitCode }));
            terminals.delete(termId);
          });
          ws.send(JSON.stringify({ type: 'created', id: termId }));
          setTimeout(() => {
            if (localTerm) {
              localTerm.resize(data.cols || 80, data.rows || 24);
              localTerm.write('');
            }
          }, 30);
        } catch (err) {
          ws.send(JSON.stringify({ type: 'error', id: termId, data: `创建终端失败: ${err.message}` }));
        }
        break;
      }
      case 'input':
        if (localTerm) localTerm.write(data.data);
        break;
      case 'resize':
        if (localTerm) localTerm.resize(data.cols, data.rows);
        break;
      case 'kill':
        if (localTerm) {
          localTerm.kill();
          terminals.delete(termId);
        }
        break;
    }
  });

  ws.on('close', () => {
    if (usedAgent && termId) {
      browserTerminals.delete(termId);
      if (agentWs && agentWs.readyState === WebSocket.OPEN) {
        agentWs.send(JSON.stringify({ type: 'kill', id: termId }));
      }
    }
    if (localTerm) {
      localTerm.kill();
      if (termId) terminals.delete(termId);
    }
  });
});

// API: 查询 agent 状态
app.get('/api/agent/status', (req, res) => {
  res.json({ connected: !!(agentWs && agentWs.readyState === WebSocket.OPEN) });
});

// ========== SSH WebSocket 处理 ==========
const sshWss = new WebSocket.Server({ noServer: true });

// 升级请求区分普通终端、SSH 和 Agent
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (url.pathname === '/ssh') {
    sshWss.handleUpgrade(request, socket, head, (ws) => {
      sshWss.emit('connection', ws, request);
    });
  } else if (url.pathname === '/logs') {
    logWss.handleUpgrade(request, socket, head, (ws) => {
      logWss.emit('connection', ws, request);
    });
  } else if (url.pathname === '/agent') {
    agentWss.handleUpgrade(request, socket, head, (ws) => {
      agentWss.emit('connection', ws, request);
    });
  } else if (url.pathname === '/local') {
    localProxyWss.handleUpgrade(request, socket, head, (ws) => {
      localProxyWss.emit('connection', ws, request);
    });
  } else {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  }
});

// 存储活跃的 SSH 终端会话
const sshTerminals = new Map();

sshWss.on('connection', (ws) => {
  let sshSessionId = null;
  let ssh = null;
  let stream = null;

  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg);

      switch (data.type) {
        case 'connect': {
          // 建立 SSH 连接
          const sshConfig = {
            host: data.host,
            port: data.port || 22,
            username: data.username,
            readyTimeout: 10000,
          };

          if (data.privateKeyPath) {
            try {
              sshConfig.privateKey = fs.readFileSync(data.privateKeyPath);
            } catch (e) {
              ws.send(JSON.stringify({ type: 'error', data: `无法读取私钥: ${e.message}` }));
              return;
            }
          } else if (data.password) {
            sshConfig.password = data.password;
          } else {
            ws.send(JSON.stringify({ type: 'error', data: '请提供密码或私钥路径' }));
            return;
          }

          sshSessionId = data.sessionId || uuidv4();
          ssh = new SSHClient();

          ssh.on('ready', () => {
            ssh.shell({
              term: 'xterm-256color',
              cols: data.cols || 80,
              rows: data.rows || 24,
            }, (err, shellStream) => {
              if (err) {
                ws.send(JSON.stringify({ type: 'error', data: `Shell 启动失败: ${err.message}` }));
                ssh.end();
                return;
              }

              stream = shellStream;
              sshTerminals.set(sshSessionId, { ssh, stream, ws });

              // 立即通知前端已连接，不用等 SFTP
              ws.send(JSON.stringify({ type: 'connected', sessionId: sshSessionId }));

              // 后台创建 SFTP 会话
              ssh.sftp((sftpErr, sftp) => {
                if (!sftpErr) {
                  sftpSessions.set(sshSessionId, { ssh, sftp, host: data.host, username: data.username });
                }
              });

              const { StringDecoder } = require('string_decoder');
              const sshUtf8Decoder = new StringDecoder('utf8');
              const sshStderrDecoder = new StringDecoder('utf8');
              stream.on('data', (data) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'output', data: sshUtf8Decoder.write(data) }));
                }
              });

              stream.stderr.on('data', (data) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'output', data: sshStderrDecoder.write(data) }));
                }
              });

              stream.on('close', () => {
                ws.send(JSON.stringify({ type: 'exit', code: 0 }));
                sshTerminals.delete(sshSessionId);
              });
            });
          });

          ssh.on('error', (err) => {
            ws.send(JSON.stringify({ type: 'error', data: `SSH 连接错误: ${err.message}` }));
            sshTerminals.delete(sshSessionId);
          });

          ssh.on('close', () => {
            ws.send(JSON.stringify({ type: 'exit', code: 0 }));
            sshTerminals.delete(sshSessionId);
          });

          ssh.connect(sshConfig);
          break;
        }

        case 'input': {
          // 发送输入到 SSH 终端
          if (stream) {
            stream.write(data.data);
          }
          break;
        }

        case 'resize': {
          // 调整终端大小
          if (stream) {
            stream.setWindow(data.rows, data.cols, 0, 0);
          }
          break;
        }

        case 'close': {
          // 关闭 SSH 连接
          if (stream) stream.close();
          if (ssh) ssh.end();
          if (sshSessionId) sshTerminals.delete(sshSessionId);
          break;
        }
      }
    } catch (e) {
      console.error('SSH WebSocket 消息处理错误:', e);
    }
  });

  ws.on('close', () => {
    if (stream) stream.close();
    if (ssh) ssh.end();
    if (sshSessionId) sshTerminals.delete(sshSessionId);
  });
});

// ========== 服务器监控 API ==========

// 通过 SSH exec 执行命令的辅助函数
function sshExec(sessionId, command) {
  return new Promise((resolve, reject) => {
    // 优先复用已有的 SSH 终端会话
    const sshTerminal = sshTerminals.get(sessionId);
    const sftpSession = sftpSessions.get(sessionId);
    
    let ssh = null;
    if (sshTerminal && sshTerminal.ssh) {
      ssh = sshTerminal.ssh;
    } else if (sftpSession && sftpSession.ssh) {
      ssh = sftpSession.ssh;
    }
    
    if (!ssh) {
      return reject(new Error('SSH 会话不存在，请先连接服务器'));
    }
    
    ssh.exec(command, (err, stream) => {
      if (err) return reject(err);
      let stdout = '';
      let stderr = '';
      stream.on('data', (data) => { stdout += data.toString(); });
      stream.stderr.on('data', (data) => { stderr += data.toString(); });
      stream.on('close', (code) => {
        if (code !== 0 && !stdout) {
          reject(new Error(stderr || `命令退出码: ${code}`));
        } else {
          resolve(stdout);
        }
      });
    });
  });
}

// GET /api/monitor/system — 获取系统信息
app.get('/api/monitor/system', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    const [hostname, osInfo, uptime] = await Promise.all([
      sshExec(sessionId, 'hostname'),
      sshExec(sessionId, 'uname -srm'),
      sshExec(sessionId, 'uptime -p 2>/dev/null || uptime'),
    ]);
    
    res.json({
      hostname: hostname.trim(),
      os: osInfo.trim(),
      uptime: uptime.trim(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/monitor/cpu — 获取 CPU 使用率
app.get('/api/monitor/cpu', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    // 尝试 mpstat，回退到 top
    let output;
    try {
      output = await sshExec(sessionId, "mpstat 1 1 2>/dev/null | tail -1 | awk '{print 100-$NF}'");
    } catch {
      output = await sshExec(sessionId, "top -bn1 | grep 'Cpu(s)' | awk '{print 100-$8}'");
    }
    const usage = parseFloat(output.trim()) || 0;
    res.json({ usage: Math.round(usage * 100) / 100 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/monitor/memory — 获取内存信息
app.get('/api/monitor/memory', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    const output = await sshExec(sessionId, "free -m | awk 'NR==2{printf \"%s %s %s %s\", $2, $3, $4, $7}'");
    const parts = output.trim().split(/\s+/);
    const total = parseInt(parts[0]) || 0;
    const used = parseInt(parts[1]) || 0;
    const free = parseInt(parts[2]) || 0;
    const available = parseInt(parts[3]) || free;
    
    res.json({
      total,
      used,
      free,
      available,
      usagePercent: total > 0 ? Math.round((used / total) * 10000) / 100 : 0,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/monitor/disk — 获取磁盘信息
app.get('/api/monitor/disk', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    const output = await sshExec(sessionId, "df -h --output=source,size,used,avail,pcent,target 2>/dev/null | grep '^/' || df -h | grep '^/'");
    const lines = output.trim().split('\n').filter(Boolean);
    const partitions = lines.map(line => {
      const parts = line.split(/\s+/);
      // df -h --output 格式: source size used avail pcent target
      // 传统 df 格式: Filesystem Size Used Avail Use% Mounted
      if (parts.length >= 6) {
        return {
          filesystem: parts[0],
          size: parts[1],
          used: parts[2],
          available: parts[3],
          usagePercent: parseFloat(parts[4]) || 0,
          mountpoint: parts[5],
        };
      } else if (parts.length >= 5) {
        return {
          filesystem: parts[0],
          size: parts[1],
          used: parts[2],
          available: parts[3],
          usagePercent: parseFloat(parts[4]) || 0,
          mountpoint: parts[5] || '/',
        };
      }
      return null;
    }).filter(Boolean);
    
    res.json({ partitions });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/monitor/network — 获取网络流量
app.get('/api/monitor/network', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    // 读取两次 /proc/net/dev 计算差值（1秒间隔）
    const cmd = `cat /proc/net/dev | awk 'NR>2{print $1, $2, $10}' | head -5`;
    const output1 = await sshExec(sessionId, cmd);
    await new Promise(r => setTimeout(r, 1000));
    const output2 = await sshExec(sessionId, cmd);
    
    const parseNet = (output) => {
      const result = {};
      output.trim().split('\n').forEach(line => {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 3) {
          const iface = parts[0].replace(':', '');
          if (iface !== 'lo') {
            result[iface] = {
              rxBytes: parseInt(parts[1]) || 0,
              txBytes: parseInt(parts[2]) || 0,
            };
          }
        }
      });
      return result;
    };
    
    const net1 = parseNet(output1);
    const net2 = parseNet(output2);
    
    const interfaces = {};
    for (const iface of Object.keys(net2)) {
      const prev = net1[iface] || { rxBytes: 0, txBytes: 0 };
      const curr = net2[iface];
      interfaces[iface] = {
        rxSpeed: Math.max(0, curr.rxBytes - prev.rxBytes), // bytes/sec
        txSpeed: Math.max(0, curr.txBytes - prev.txBytes),
        rxTotal: curr.rxBytes,
        txTotal: curr.txBytes,
      };
    }
    
    res.json({ interfaces });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/monitor/processes — 获取进程列表 Top 10
app.get('/api/monitor/processes', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    const output = await sshExec(sessionId, "ps aux --sort=-%cpu | head -11");
    const lines = output.trim().split('\n');
    // 跳过 header
    const processes = lines.slice(1).map(line => {
      const parts = line.split(/\s+/);
      if (parts.length >= 11) {
        return {
          user: parts[0],
          pid: parts[1],
          cpu: parts[2],
          mem: parts[3],
          vsz: parts[4],
          rss: parts[5],
          stat: parts[7],
          start: parts[8],
          time: parts[9],
          command: parts.slice(10).join(' '),
        };
      }
      return null;
    }).filter(Boolean);
    
    res.json({ processes });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ========== 日志查看器 API ==========

// 常见日志路径
const COMMON_LOG_PATHS = [
  { path: '/var/log/syslog', label: 'Syslog', description: '系统日志' },
  { path: '/var/log/messages', label: 'Messages', description: '系统消息' },
  { path: '/var/log/auth.log', label: 'Auth Log', description: '认证日志' },
  { path: '/var/log/kern.log', label: 'Kernel Log', description: '内核日志' },
  { path: '/var/log/dmesg', label: 'dmesg', description: '内核环形缓冲区' },
  { path: '/var/log/nginx/access.log', label: 'Nginx Access', description: 'Nginx 访问日志' },
  { path: '/var/log/nginx/error.log', label: 'Nginx Error', description: 'Nginx 错误日志' },
  { path: '/var/log/apache2/access.log', label: 'Apache Access', description: 'Apache 访问日志' },
  { path: '/var/log/apache2/error.log', label: 'Apache Error', description: 'Apache 错误日志' },
  { path: '/var/log/mysql/error.log', label: 'MySQL Error', description: 'MySQL 错误日志' },
  { path: '/var/log/docker.log', label: 'Docker Log', description: 'Docker 日志' },
  { path: '/var/log/journal/', label: 'Journal', description: 'Systemd Journal' },
  { path: '/var/log/cron.log', label: 'Cron Log', description: '定时任务日志' },
  { path: '/var/log/mail.log', label: 'Mail Log', description: '邮件日志' },
  { path: '/var/log/secure', label: 'Secure', description: '安全日志 (CentOS)' },
  { path: '/var/log/boot.log', label: 'Boot Log', description: '启动日志' },
];

app.get('/api/logs/common-paths', (req, res) => {
  res.json(COMMON_LOG_PATHS);
});

// ========== 日志 WebSocket ==========
const logWss = new WebSocket.Server({ noServer: true });

// 存储活跃的日志流
const logStreams = new Map();

logWss.on('connection', (ws) => {
  let logSessionId = null;
  let ssh = null;
  let stream = null;

  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg);

      switch (data.type) {
        case 'start': {
          // 停止已有流
          if (stream) {
            stream.close();
            stream = null;
          }
          if (ssh) {
            ssh.end();
            ssh = null;
          }

          const { sessionId, filePath, keyword } = data;
          if (!sessionId || !filePath) {
            ws.send(JSON.stringify({ type: 'error', data: '缺少 sessionId 或 filePath' }));
            return;
          }

          // 复用已有的 SSH 终端会话或 SFTP 会话
          const sshTerminal = sshTerminals.get(sessionId);
          const sftpSession = sftpSessions.get(sessionId);
          if (sshTerminal && sshTerminal.ssh) {
            ssh = sshTerminal.ssh;
          } else if (sftpSession && sftpSession.ssh) {
            ssh = sftpSession.ssh;
          }

          if (!ssh) {
            ws.send(JSON.stringify({ type: 'error', data: 'SSH 会话不存在，请先连接服务器' }));
            return;
          }

          logSessionId = sessionId;
          // 构建 tail 命令，支持关键词过滤
          const escapedPath = filePath.replace(/'/g, "'\\''");
          let cmd = `tail -n 200 -f '${escapedPath}'`;
          if (keyword) {
            const escapedKeyword = keyword.replace(/'/g, "'\\''");
            cmd = `tail -n 200 -f '${escapedPath}' | grep --line-buffered -i '${escapedKeyword}'`;
          }

          ssh.exec(cmd, (err, execStream) => {
            if (err) {
              ws.send(JSON.stringify({ type: 'error', data: `执行失败: ${err.message}` }));
              return;
            }

            stream = execStream;
            logStreams.set(logSessionId, { ssh, stream });

            ws.send(JSON.stringify({ type: 'started', sessionId: logSessionId, filePath }));

            let buffer = '';
            execStream.on('data', (chunk) => {
              buffer += chunk.toString('utf-8');
              // 按行分割
              const lines = buffer.split('\n');
              buffer = lines.pop() || ''; // 保留最后一个不完整的行
              for (const line of lines) {
                if (line && ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'log', data: line }));
                }
              }
            });

            execStream.stderr.on('data', (chunk) => {
              const errText = chunk.toString('utf-8').trim();
              if (errText && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'log', data: `[stderr] ${errText}` }));
              }
            });

            execStream.on('close', (code) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'stopped', code }));
              }
              logStreams.delete(logSessionId);
              stream = null;
            });
          });
          break;
        }

        case 'stop': {
          if (stream) {
            stream.close();
            stream = null;
          }
          if (logSessionId) {
            logStreams.delete(logSessionId);
          }
          ws.send(JSON.stringify({ type: 'stopped' }));
          break;
        }

        case 'search': {
          // 前端搜索不需要后端操作，但保留接口
          ws.send(JSON.stringify({ type: 'search-ack', keyword: data.keyword }));
          break;
        }
      }
    } catch (e) {
      console.error('日志 WebSocket 消息处理错误:', e);
    }
  });

  ws.on('close', () => {
    if (stream) {
      stream.close();
      stream = null;
    }
    if (logSessionId) {
      logStreams.delete(logSessionId);
    }
  });
});

// ========== Cron 定时任务管理 API ==========

const cronParser = require('cron-parser');

// Cron 表达式验证
function validateCronExpression(expr) {
  try {
    const parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) return { valid: false, error: 'Cron 表达式必须包含5个部分（分 时 日 月 周）' };
    cronParser.parseExpression(expr);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: e.message };
  }
}

// 解析 crontab -l 输出
function parseCrontab(output) {
  const lines = output.split('\n').filter(line => line.trim() && !line.startsWith('#'));
  const disabledLines = output.split('\n').filter(line => line.trim().startsWith('#'));
  
  const tasks = [];
  const allLines = output.split('\n');
  
  for (let i = 0; i < allLines.length; i++) {
    const rawLine = allLines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    
    const disabled = trimmed.startsWith('#');
    const cleanLine = disabled ? trimmed.replace(/^#\s*/, '') : trimmed;
    
    // 跳过环境变量行等非 cron 行
    const parts = cleanLine.split(/\s+/);
    if (parts.length < 6) continue;
    
    // 尝试提取 cron 5 段
    const cronPart = parts.slice(0, 5).join(' ');
    const command = parts.slice(5).join(' ');
    
    // 验证是否是合法 cron 表达式
    const validation = validateCronExpression(cronPart);
    if (!validation.valid) continue;
    
    tasks.push({
      id: i,
      expression: cronPart,
      command: command,
      enabled: !disabled,
      rawLine: rawLine,
    });
  }
  
  return tasks;
}

// 从 SSH 终端会话或 SFTP 会话获取可用的 SSH 连接
function getSSHFromSession(sessionId) {
  const sshTerminal = sshTerminals.get(sessionId);
  const sftpSession = sftpSessions.get(sessionId);
  if (sshTerminal && sshTerminal.ssh) return sshTerminal.ssh;
  if (sftpSession && sftpSession.ssh) return sftpSession.ssh;
  return null;
}

// 获取当前 cron 任务列表
app.get('/api/cron/list', async (req, res) => {
  const { sessionId } = req.query;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  
  try {
    const output = await sshExec(sessionId, 'crontab -l 2>/dev/null || echo ""');
    const tasks = parseCrontab(output);
    res.json({ tasks, total: tasks.length });
  } catch (e) {
    // crontab -l 可能返回非零退出码当没有 crontab 时
    res.json({ tasks: [], total: 0 });
  }
});

// 添加 cron 任务
app.post('/api/cron/add', async (req, res) => {
  const { sessionId, expression, command } = req.body;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  if (!expression || !command) return res.status(400).json({ error: '缺少 cron 表达式或命令' });
  
  const validation = validateCronExpression(expression);
  if (!validation.valid) {
    return res.status(400).json({ error: `无效的 cron 表达式: ${validation.error}` });
  }
  
  try {
    // 先备份当前 crontab
    let current = '';
    try {
      current = await sshExec(sessionId, 'crontab -l 2>/dev/null || echo ""');
    } catch {
      current = '';
    }
    
    // 添加新行
    const newCrontab = current.trim()
      ? `${current.trim()}\n${expression} ${command}\n`
      : `${expression} ${command}\n`;
    
    // 写入新的 crontab（用 base64 避免引号问题）
    const b64 = Buffer.from(newCrontab).toString('base64');
    await sshExec(sessionId, `echo '${b64}' | base64 -d | crontab -`);
    
    res.json({ success: true, message: '任务已添加' });
  } catch (e) {
    res.status(500).json({ error: `添加失败: ${e.message}` });
  }
});

// 更新 cron 任务
app.post('/api/cron/update', async (req, res) => {
  const { sessionId, lineIndex, expression, command } = req.body;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  if (lineIndex === undefined || !expression || !command) {
    return res.status(400).json({ error: '缺少必要参数' });
  }
  
  const validation = validateCronExpression(expression);
  if (!validation.valid) {
    return res.status(400).json({ error: `无效的 cron 表达式: ${validation.error}` });
  }
  
  try {
    let current = '';
    try {
      current = await sshExec(sessionId, 'crontab -l 2>/dev/null || echo ""');
    } catch {
      current = '';
    }
    
    const lines = current.split('\n');
    if (lineIndex < 0 || lineIndex >= lines.length) {
      return res.status(400).json({ error: '无效的行索引' });
    }
    
    // 判断原行是否被注释（禁用状态）
    const wasDisabled = lines[lineIndex].trim().startsWith('#');
    const prefix = wasDisabled ? '# ' : '';
    lines[lineIndex] = `${prefix}${expression} ${command}`;
    
    const newCrontab = lines.join('\n');
    const b64 = Buffer.from(newCrontab).toString('base64');
    await sshExec(sessionId, `echo '${b64}' | base64 -d | crontab -`);
    
    res.json({ success: true, message: '任务已更新' });
  } catch (e) {
    res.status(500).json({ error: `更新失败: ${e.message}` });
  }
});

// 删除 cron 任务
app.delete('/api/cron/remove', async (req, res) => {
  const { sessionId, lineIndex } = req.body;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  if (lineIndex === undefined) return res.status(400).json({ error: '缺少 lineIndex' });
  
  try {
    let current = '';
    try {
      current = await sshExec(sessionId, 'crontab -l 2>/dev/null || echo ""');
    } catch {
      current = '';
    }
    
    const lines = current.split('\n');
    if (lineIndex < 0 || lineIndex >= lines.length) {
      return res.status(400).json({ error: '无效的行索引' });
    }
    
    lines.splice(lineIndex, 1);
    const newCrontab = lines.join('\n');
    const b64 = Buffer.from(newCrontab).toString('base64');
    await sshExec(sessionId, `echo '${b64}' | base64 -d | crontab -`);
    
    res.json({ success: true, message: '任务已删除' });
  } catch (e) {
    res.status(500).json({ error: `删除失败: ${e.message}` });
  }
});

// 启用/禁用 cron 任务
app.post('/api/cron/toggle', async (req, res) => {
  const { sessionId, lineIndex, enabled } = req.body;
  if (!sessionId) return res.status(400).json({ error: '缺少 sessionId' });
  if (lineIndex === undefined || enabled === undefined) {
    return res.status(400).json({ error: '缺少必要参数' });
  }
  
  try {
    let current = '';
    try {
      current = await sshExec(sessionId, 'crontab -l 2>/dev/null || echo ""');
    } catch {
      current = '';
    }
    
    const lines = current.split('\n');
    if (lineIndex < 0 || lineIndex >= lines.length) {
      return res.status(400).json({ error: '无效的行索引' });
    }
    
    let line = lines[lineIndex].trim();
    if (enabled) {
      // 启用：去掉注释
      line = line.replace(/^#\s*/, '');
    } else {
      // 禁用：加注释
      if (!line.startsWith('#')) {
        line = `# ${line}`;
      }
    }
    lines[lineIndex] = line;
    
    const newCrontab = lines.join('\n');
    const b64 = Buffer.from(newCrontab).toString('base64');
    await sshExec(sessionId, `echo '${b64}' | base64 -d | crontab -`);
    
    res.json({ success: true, message: enabled ? '任务已启用' : '任务已禁用' });
  } catch (e) {
    res.status(500).json({ error: `操作失败: ${e.message}` });
  }
});

// 验证 cron 表达式
app.post('/api/cron/validate', (req, res) => {
  const { expression } = req.body;
  if (!expression) return res.status(400).json({ error: '缺少 cron 表达式' });
  
  const result = validateCronExpression(expression);
  res.json(result);
});

// 提供静态文件（生产环境）— 必须放在所有 API 路由之后
app.use(express.static(clientDistDir));
app.get('*', (req, res) => {
  res.sendFile(path.join(clientDistDir, 'index.html'));
});

let activePort = null;

function startServer(options = {}) {
  const port = Number(
    options.port
    || process.env.PORT
    || process.env.SERVER_PORT
    || appConfig.serverPort
    || 9006
  );

  if (server.listening) {
    return Promise.resolve({ app, server, port: activePort || port });
  }

  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };

    const onListening = () => {
      server.off('error', onError);
      activePort = port;
      console.log(`终端管理器服务已启动: http://localhost:${port}`);
      console.log(`本地终端 WebSocket: ws://localhost:${port}/local`);
      console.log(`SSH WebSocket 地址: ws://localhost:${port}/ssh`);
      console.log(`Agent 连接地址:   ws://localhost:${port}/agent`);
      resolve({ app, server, port });
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port);
  });
}

function stopServer() {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        activePort = null;
        resolve();
      }
    });
  });
}

module.exports = {
  app,
  server,
  startServer,
  stopServer,
};

if (require.main === module) {
  startServer().catch((error) => {
    console.error('服务启动失败:', error);
    process.exit(1);
  });
}
