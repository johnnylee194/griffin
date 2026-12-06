# Griffin 运维指南

> 本文档记录多环境部署、CI 测试与数据增量备份方案。

---

## 服务器信息示例

| 项目 | 值 |
|------|-----|
| 服务器域名 | example.com |
| 用户名 | your-user |
| 生产环境路径 | ~/griffin |
| 测试/预发环境路径 | ~/griffin-staging |
| SSH 端口 | 22 |

---

## 多环境配置

同台服务器部署多套环境时，统一使用同一份 `docker-compose.yml`，通过各自项目目录及根目录下的 `.env`（`CONTAINER_NAME`、`HOST_PORT` 必填）实现容器名、Compose 项目名、网络、镜像、端口与数据的完全隔离：

| 环境 | 配置文件 | `.env` 示例（`CONTAINER_NAME` / `HOST_PORT`） | 数据库路径 |
|------|---------|-----------------------------------------------|-----------|
| 生产 | `docker-compose.yml` | `griffin` / `8080` | `~/griffin/data/griffin.db` |
| 测试/预发 | `docker-compose.yml` | `griffin-staging` / `8081` | `~/griffin-staging/data/griffin.db` |
| 本地开发 | 根目录 `.env` | 无（直接运行：前端 `5173` / 后端 `3000`） | `./data/griffin.db` |

### 启动与切换环境

```bash
# 生产环境（在 ~/griffin 目录下）
docker compose up -d --build

# 测试/预发环境（在 ~/griffin-staging 目录下，命令完全一致）
docker compose up -d --build
```

### 环境变量

生产、测试与本地开发统一使用项目根目录下的 `.env` 文件（可从 `.env.example` 复制生成）。其中 `CONTAINER_NAME` 与 `HOST_PORT` 为 Docker Compose 启动必填项，未配置时会在启动前报错中止：

```env
CONTAINER_NAME=griffin
HOST_PORT=8080
DATABASE_URL="file:./data/griffin.db"
JWT_SECRET=<使用随机生成的64位十六进制强密钥>
JWT_EXPIRES_IN=7d
PORT=3000
```

### 数据库隔离与同步

每个环境使用各自项目目录下的 `./data/griffin.db`。如需将生产最新数据同步到测试环境验证：

```bash
sudo cp ~/griffin/data/griffin.db ~/griffin-staging/data/griffin.db
```

---

## CI 自动测试与部署流程

### 工作流程

1. 推送代码或发起 PR 到 `main` 分支时，GitHub Actions（`.github/workflows/test.yml`）会自动运行：
   - 后端单元测试（`backend` Vitest）
   - 前端单元测试（`frontend` Vitest）
   - 端到端测试（`e2e` Playwright，使用独立隔离库 `e2e/data/e2e.db`）
2. CI 测试通过后，在服务器上拉取最新代码并重建容器：

```bash
# 先在测试/预发环境验证
cd ~/griffin-staging
git pull origin main
docker compose up -d --build

# 验证无误后更新生产环境
cd ~/griffin
git pull origin main
docker compose up -d --build
```

### 回滚

```bash
cd ~/griffin
git log --oneline -n 5
git checkout <commit-hash>
docker compose up -d --build
```

---

## 数据备份策略（宿主机集中式私有仓库增量备份）

Griffin 业务仓库不再自带独立的备份脚本与 `BACKUP_REPO_PATH` 环境变量。生产环境的 `~/griffin/data/griffin.db` 由宿主机上**独立的集中式私有备份仓库**统一纳管（通过备份仓库内的 `backup-all.sh` + `targets.conf` 每日定时执行完整性校验、原子导出 `griffin.sql` 并增量推送）：

- **集中纳管**：与宿主机上的其他自托管 SQLite 项目共享同一套校验、导出与推送机制，无需在各业务仓库重复维护备份脚本与独立 `crontab`。
- **省空间**：本地不堆积多个 `.db` 文件，Git 对纯文本 `.sql` 自动增量压缩，且可在 GitHub 查看每次新增对局的 diff。
- **防污染**：仅在备份仓库的 `targets.conf` 中登记生产环境数据库路径，测试/预发环境 `~/griffin-staging/data/griffin.db` 不纳入配置。
- **防损坏**：导出前由集中备份脚本自动执行 `PRAGMA integrity_check` 校验数据库完好性。

### 1. 备份仓库 `targets.conf` 标准注册行

在宿主机独立备份仓库的 `targets.conf` 中，Griffin 的标准注册配置如下（供核对与重建时参考）：

```text
griffin|/home/your-user/griffin/data/griffin.db|SELECT 'games=' || COUNT(*) FROM games
```

### 2. 升级前手动文件快照

在进行重大版本升级或数据库变更前，建议在项目根目录先保留一份本地 `.db` 快照：

```bash
cd ~/griffin
cp data/griffin.db ./backup-$(date +%Y%m%d).db
```

### 3. 从集中备份仓库恢复数据库（SOP）

由于集中式备份仓库同时存放多个项目的备份文件（如 `griffin.sql`、`vesta.sql` 等），恢复历史版本时**切勿**在备份仓库中执行 `git checkout <commit-hash>` 切换整库，请使用 `git show` 单文件提取并直接导入：

```bash
# 1. 停止容器
cd ~/griffin && docker compose down

# 2. 查看 griffin.sql 的历史提交记录，确认目标 <commit-hash>
git -C /path/to/your-backup-repo log --oneline -- griffin.sql

# 3. 移走旧库，并单文件提取指定版本的 griffin.sql 导入恢复
#    （恢复最新版本可将 <commit-hash> 替换为 HEAD）
mv ~/griffin/data/griffin.db ~/griffin/data/griffin.db.broken
git -C /path/to/your-backup-repo show <commit-hash>:griffin.sql | sqlite3 data/griffin.db

# 4. 验证恢复后的记录数并重新启动服务
sqlite3 ~/griffin/data/griffin.db "SELECT COUNT(*) FROM games;"
cd ~/griffin && docker compose up -d
```

---

## 日常维护

### 启用远程 MCP 服务（接入 Gemini Web Chat）

Griffin 后端内置了只读远程 MCP 服务（Streamable HTTP + 标准 OAuth 2.1 授权），默认关闭，可通过根目录 `.env` 按环境按需开启：

```env
MCP_ENABLED=true
MCP_PUBLIC_URL=https://griffin.example.com
# 可选：限制 OAuth 动态客户端注册允许的回调域名白名单
# MCP_ALLOWED_REDIRECT_HOSTS=gemini.google.com,vertexaisearch.cloud.google.com
```

配置要点：
1. **公网 HTTPS 与 Nginx**：确保站点通过 HTTPS 访问，并参考仓库根目录 `nginx.conf` 中的 `location /mcp` 配置（关闭 `proxy_buffering`，透传 `X-Forwarded-Proto`）。
2. **重启生效**：修改 `.env` 后执行 `docker compose up -d --build`。
3. **在 Gemini Web Chat 中添加自定义 MCP**：
   - 填写 MCP Server URL：`https://griffin.example.com/mcp`
   - Gemini 会自动通过 `/.well-known/oauth-protected-resource` 与 `/.well-known/oauth-authorization-server` 发现 OAuth 2.1 端点并跳转至 Griffin 授权登录页。
   - 使用你的 Griffin 账号密码登录并确认只读授权即可完成绑定（Access Token 1 小时，Refresh Token 90 天自动轮换续期，持久化于 SQLite，重启容器不掉线）。

### 清理 Docker 资源

```bash
# 清理未使用的镜像与构建缓存
docker system prune -a

# 清理容器日志（替换为 .env 中的 CONTAINER_NAME）
sudo truncate -s 0 $(docker inspect --format='{{.LogPath}}' <CONTAINER_NAME>)
```

### 监控资源

```bash
# 容器 CPU、内存占用
docker stats

# 磁盘使用情况
df -h
```
