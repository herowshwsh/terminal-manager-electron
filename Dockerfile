# ===== 阶段1: 构建前端 =====
FROM node:20-alpine AS builder

WORKDIR /app

# 安装客户端依赖并构建
COPY client/package*.json ./client/
RUN cd client && npm ci

COPY config/ ./config/
COPY client/ ./client/
RUN cd client && npm run build

# ===== 阶段2: 生产镜像 =====
FROM node:20-bookworm-slim

# node-pty 需要编译工具
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 安装服务端依赖
COPY package*.json ./
RUN npm ci --omit=dev

# 复制服务端代码
COPY server/ ./server/
COPY config/ ./config/

# 复制构建好的前端
COPY --from=builder /app/client/dist ./client/dist

# 创建上传目录
RUN mkdir -p /app/server/uploads

# 环境变量
ENV NODE_ENV=production
ENV PORT=9006

EXPOSE 9006

CMD ["node", "server/index.js"]
