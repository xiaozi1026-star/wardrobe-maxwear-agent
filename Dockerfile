# 魔搭创空间免费 CPU 机型要求使用 Debian/Ubuntu 系基础镜像（不支持 Alpine）
FROM node:22-slim

WORKDIR /app

# 国内镜像加速，确保阿里魔搭创空间构建快速稳定
RUN npm config set registry https://registry.npmmirror.com

COPY package*.json ./
# 显式 --include=dev，避免宿主机/构建器预置 NODE_ENV=production 导致漏装 vite、typescript 与 tsx
RUN npm ci --include=dev --no-audit --no-fund

COPY . .
RUN npm run build

# 魔搭创空间强制要求监听 0.0.0.0:7860
EXPOSE 7860
ENV HOST=0.0.0.0
ENV PORT=7860
ENV NODE_ENV=production

CMD ["./node_modules/.bin/tsx", "server/index.ts"]
