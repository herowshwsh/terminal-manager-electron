# Terminal Manager

一个面向运维场景的 Web 终端工作台，支持本地终端、SSH 远程终端、服务器资产视图、连接状态反馈、操作日志、文件管理、监控、日志查看、定时任务和命令片段管理。

## 功能概览

- **终端工作台**：支持本地终端、SSH 远程终端、多标签和分屏操作。
- **SSH 连接管理**：支持密码登录和私钥登录，连接成功后自动保存历史连接，下次可从历史记录快速连接。
- **服务器资产区**：左侧展示当前在线 SSH 资产，支持搜索、按环境分组，SSH 关闭后资产自动移除。
- **顶部状态栏**：展示当前上下文、后端连接状态、SSH 会话数量、终端数量和最近连接状态。
- **操作日志面板**：底部记录工作台就绪、连接中、连接成功、连接失败、连接断开等关键事件。
- **文件管理**：支持本地文件浏览、上传、下载、删除、重命名、创建目录；SSH 会话可使用 SFTP 管理远程文件。
- **服务器监控**：基于 SSH 会话查看系统信息、CPU、内存、磁盘、网络和进程信息。
- **日志查看器**：支持通过 SSH 查看远程常见日志路径，并进行实时日志流查看。
- **定时任务管理**：支持查看、添加、编辑、启停、删除远程服务器 crontab 任务。
- **命令片段和命令收藏**：保存常用命令或脚本片段，一键发送到当前终端。
- **主题系统**：内置多套运维风格主题，并支持自定义颜色。

## 技术栈

后端：

- Node.js
- Express
- ws
- node-pty
- ssh2
- multer
- JSON 文件存储

前端：

- React 18
- TypeScript
- Vite
- Ant Design 5
- xterm.js

## 环境要求

- Node.js 18+，建议使用当前 LTS 版本。
- npm 9+。
- 需要可编译原生模块的构建工具，因为 `node-pty` 依赖原生编译。

macOS：

```bash
xcode-select --install
```

Ubuntu / Debian：

```bash
sudo apt update
sudo apt install -y build-essential python3 make g++
```

Windows：

- 建议使用 WSL2 运行本项目。
- 如果直接在 Windows 运行，需要准备 Visual Studio Build Tools 和 Python。

## 安装依赖

在项目根目录执行：

```bash
npm install
cd client
npm install
cd ..
```

如果是严格按照锁文件安装，也可以使用：

```bash
npm ci
cd client
npm ci
cd ..
```

## 开发模式运行

在项目根目录执行：

```bash
npm run dev
```

该命令会同时启动：

- 后端服务：http://localhost:9006
- 前端开发服务：http://localhost:3007
- 本地终端 WebSocket：ws://localhost:9006/local
- SSH 终端 WebSocket：ws://localhost:9006/ssh

浏览器访问：

```text
http://localhost:3007
```

开发模式下，Vite 会把 `/api`、`/ws`、`/ssh` 代理到后端服务。

端口统一配置在根目录文件：

```text
config/app-config.json
```

## 远程部署和本机终端

远程部署后，浏览器不能直接创建当前电脑的 shell。要让“本地终端”显示当前电脑，需要在当前电脑运行本机 Agent：

```bash
npm run agent -- --server ws://服务器地址:9006
```

如果服务通过 HTTPS/WSS 暴露，使用：

```bash
npm run agent -- --server wss://你的域名
```

没有连接 Agent 时，远程访问不会回退打开服务器 shell。仅通过 `localhost` 访问后端时，会允许开发模式下使用后端所在机器的 shell。

## 生产模式运行

先构建前端：

```bash
npm run build
```

再启动后端：

```bash
npm start
```

生产模式下后端会托管 `client/dist`，访问：

```text
http://localhost:9006
```

如需指定端口：

```bash
PORT=8080 npm start
```

然后访问：

```text
http://localhost:8080
```

## Docker 部署

确保已安装 Docker 和 Docker Compose，然后执行：

```bash
# 构建并启动
docker compose up -d --build

# 查看日志
docker compose logs -f

# 停止
docker compose down
```

启动后访问：

```text
http://服务器IP:9006
```

如需指定端口：

```bash
PORT=8080 docker compose up -d --build
```

上传的文件会持久化在 Docker volume 中，`docker compose down` 后数据不会丢失。

## Linux 服务器部署（PM2）

适用于已有 Node.js 环境的 Linux 服务器，使用 PM2 做进程守护。

### 环境要求

- Node.js 18+
- npm 9+
- PM2（`npm install -g pm2`）

### 部署步骤

```bash
# 1. 在本地构建前端
npm run build

# 2. 将项目上传到服务器（排除不需要的文件）
rsync -avz --exclude='node_modules' --exclude='.git' --exclude='release' \
  --exclude='electron' --exclude='.claude' --exclude='.DS_Store' \
  --exclude='client/node_modules' \
  ./ root@服务器IP:/home/serve/terminal-manager/

# 3. SSH 登录服务器
ssh root@服务器IP

# 4. 进入项目目录
cd /home/serve/terminal-manager

# 5. 安装服务端依赖
npm install --omit=dev

# 6. 修改端口（可选，默认 9006）
# 编辑 config/app-config.json 中的 serverPort

# 7. 用 PM2 启动
PORT=3007 pm2 start server/index.js --name terminal-manager

# 8. 设置开机自启
pm2 save
pm2 startup
```

启动后访问：

```text
http://服务器IP:3007
```

### 常用命令

```bash
pm2 status              # 查看状态
pm2 logs terminal-manager  # 查看日志
pm2 restart terminal-manager  # 重启
pm2 stop terminal-manager     # 停止
pm2 delete terminal-manager   # 删除
```

### 注意事项

- 终端直接使用服务器 shell，所有人共享同一台服务器，适合个人或信任的团队使用。
- 建议不要以 root 身份运行，可创建普通用户并用 `su` 切换后启动。
- 如需外网访问，建议加 Nginx 反向代理 + HTTPS。

## Electron 桌面端

项目现在支持 Electron 桌面端封装，保留原来的 Web 开发模式，同时增加桌面应用入口。

开发模式启动桌面端：

```bash
npm run dev:electron
```

这个命令会：

- 启动 Vite 前端开发服务。
- 由 Electron 主进程在本机自动拉起内置后端。
- 打开桌面窗口并连接到开发中的前端页面。

打包前建议先执行一次 Electron 原生依赖重建，确保 `node-pty` 针对 Electron 运行时重新编译：

```bash
npm run rebuild:electron
```

打包命令：

```bash
# 当前系统生成安装目录内容
npm run electron:pack

# 当前系统生成正式安装包
npm run electron:dist

# 仅构建 macOS 安装包
npm run electron:dist:mac

# 仅构建 Windows 安装包
npm run electron:dist:win
```

打包输出目录：

```text
release/mac
release/win
```

说明：

- macOS 安装包默认输出到 `release/mac/`。
- Windows 安装包默认输出到 `release/win/`。
- macOS 安装包可直接在 macOS 上构建。
- Windows 安装包建议在 Windows CI 或 Windows 本机构建；虽然已经配置好 `electron-builder` 目标，但跨系统打包常常受原生依赖和签名环境限制。
- 桌面端运行时会把上传文件等可写数据放到系统用户数据目录，而不是写回应用安装目录。

## 基本使用流程

1. 打开工作台后，默认会创建一个本地终端。
2. 点击顶部标签栏里的云图标，新建 SSH 远程终端。
3. 输入主机、端口、用户名和认证方式后连接。
4. SSH 连接成功后，左侧“服务器资产”会出现对应在线资产。
5. 再次点击 SSH 按钮，可以从“连接历史”里快速连接之前的服务器。
6. 关闭 SSH 标签或远端连接断开后，左侧资产会自动移除。
7. 底部“操作日志”会记录连接、断开、失败等事件。
8. 左侧可进入文件管理、服务器监控、日志查看器、定时任务和命令片段等运维功能。

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + T` | 新建本地终端标签 |
| `Ctrl + W` | 关闭当前分屏；只有一个分屏时关闭当前标签 |
| `Ctrl + Tab` | 切换到下一个标签 |
| `Ctrl + Shift + Tab` | 切换到上一个标签 |
| `Ctrl + Backslash` | 左右分屏 |
| `Ctrl + Shift + Backslash` | 上下分屏 |
| `Ctrl + Alt + 方向键` | 在分屏之间移动焦点 |

## 数据存储

前端用户数据改为保存在浏览器 `localStorage`，默认包括：

- SSH 连接历史
- 命令收藏
- 命令历史
- 命令片段

上传和临时文件目录：

```text
server/uploads/
```

这些目录会在服务启动时自动创建。

## 常用命令

```bash
# 启动开发环境
npm run dev

# 仅启动后端
npm run dev:server

# 仅启动前端
npm run dev:client

# 构建前端
npm run build

# 生产模式启动
npm start

# 前端类型检查
cd client
node node_modules/typescript/bin/tsc --noEmit
```

## API 简览

终端和 SSH：

- `ws://localhost:9006/local`：本地终端 WebSocket。
- `ws://localhost:9006/ssh`：SSH 终端 WebSocket。
- `ws://localhost:9006/agent`：本机 Agent WebSocket。

文件和运维：

- `GET /api/files/list`：浏览本地目录。
- `POST /api/files/upload`：上传本地文件。
- `POST /api/sftp/connect`：创建 SFTP 会话。
- `GET /api/sftp/list`：浏览远程目录。
- `POST /api/transfer/local-to-remote`：本地文件传到远程。
- `POST /api/transfer/remote-to-local`：远程文件下载到本地。
- `GET /api/monitor/system`：获取远程系统信息。
- `GET /api/monitor/cpu`：获取远程 CPU 信息。
- `GET /api/monitor/memory`：获取远程内存信息。
- `GET /api/monitor/disk`：获取远程磁盘信息。
- `GET /api/monitor/processes`：获取远程进程列表。
- `GET /api/logs/common-paths`：获取常见日志路径。
- `GET /api/cron/list`：获取远程 crontab。
- `POST /api/cron/add`：添加远程 crontab 任务。
- `POST /api/cron/update`：更新远程 crontab 任务。
- `DELETE /api/cron/remove`：删除远程 crontab 任务。

## 项目结构

```text
terminal-manager/
├── package.json
├── server/
│   ├── index.js
│   └── uploads/
└── client/
    ├── package.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── App.css
        ├── theme.tsx
        ├── storage/
        │   └── localData.ts
        └── components/
            ├── Terminal.tsx
            ├── SSHTerminal.tsx
            ├── TerminalTabs.tsx
            ├── SplitTerminal.tsx
            ├── Sidebar.tsx
            ├── SSHConnectionDialog.tsx
            ├── FileManager.tsx
            ├── MonitorPanel.tsx
            ├── LogViewer.tsx
            ├── CronManager.tsx
            └── SnippetLibrary.tsx
```

## 安全说明

- 当前项目面向本地或内网使用，不建议直接暴露到公网。
- SSH 连接历史会保存在当前浏览器的 `localStorage`。如果使用密码登录，密码也会一起保存在本机浏览器里，生产使用前仍建议改造成加密存储或接入系统密钥管理。
- 文件管理接口具备读写能力，部署时应限制访问来源，并增加认证和权限控制。
- 远程监控、日志、crontab 功能依赖 SSH 用户权限，请避免使用权限过高的账号长期暴露服务。

## 常见问题

### node-pty 安装失败

先确认 Node.js 版本和系统构建工具已安装，然后重新安装依赖：

```bash
npm rebuild node-pty
```

如果仍失败，可以删除依赖后重装：

```bash
rm -rf node_modules client/node_modules
npm install
cd client
npm install
```

### 前端打不开或接口请求失败

确认开发模式下两个服务都已启动：

- `http://localhost:3007`
- `http://localhost:9006`

如果端口被占用，可以先关闭占用进程，或修改 `config/app-config.json` 中的端口配置。

### SSH 连接失败

检查以下内容：

- 主机地址和端口是否正确。
- 本机是否能访问远程服务器。
- 用户名、密码或私钥路径是否正确。
- 远程服务器是否开启 SSH 服务。
- 私钥文件权限是否正确，例如 `chmod 600 ~/.ssh/id_rsa`。

## License

MIT
