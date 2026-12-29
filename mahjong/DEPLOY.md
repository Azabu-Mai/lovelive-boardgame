# LoveLive 同人立直麻将 · 公网部署文档

> 适用代码：`/workspace/mahjong`（零依赖 Node 服务 + 单文件前端）
> 当前线上地址：<https://37ssc1burnw778dbudx.traesite.cn>
> 站点 ID：`37ssc1burnw778dbudx`（所有人可见）

---

## 1. 部署前必须知道的四件事

| 项目 | 说明 |
| --- | --- |
| 运行时 | Node.js ≥ 18（线上使用 Node 20），**无任何 npm 依赖**，不需要 `npm install` |
| 启动命令 | `node server/index.js`，监听 `process.env.PORT`，未设置时用 `3001` |
| 核心能力 | 静态页面 + **WebSocket 长连接**（路径 `/ws?room=房间号`），缺一不可 |
| 健康检查 | `GET /health` 返回 `{"ok":true,"rooms":N,"time":...}`，可用于探活 |

> 关键点：页面能打开但「连接断开 / 进不了座」，基本都是托管平台或反向代理**没有放行 WebSocket 升级**。选平台时先确认支持 WS。

依赖文件全部随代码走，没有数据库、没有构建产物：

```
mahjong/
├── package.json          # 仅 scripts/engines
├── server/
│   ├── index.js          # HTTP 静态服务 + /ws 升级 + /health
│   ├── ws.js             # 手写 WebSocket 帧解析（RFC6455）
│   ├── room.js           # 房间/座位/超时托管
│   └── protocol.js       # 消息类型
├── shared/engine/        # 牌墙、向听、役种、算点（前后端共用）
├── web/
│   ├── index.html        # 全部前端（UI + 联机 + BGM + 立绘切入）
│   └── assets/           # 牌桌背景、8 位牌手立绘、3 首 BGM（约 17MB）
└── test/                 # 引擎与端到端测试
```

合计约 29 个静态文件、17MB，压缩后上传包约 15.7MB。

---

## 2. 本地跑一遍（1 分钟）

```bash
cd /workspace/mahjong
node server/index.js          # 或 npm start
# 浏览器打开 http://localhost:3001
```

自测：

```bash
npm test                      # 引擎与对局状态机测试，26 项通过
curl -s http://localhost:3001/health
```

局域网内朋友想先试玩，把 `localhost` 换成本机内网 IP 即可（如 `http://192.168.1.10:3001`）。

---

## 3. 方式 A：TRAE 一键部署（当前线上用的就是这条路）

适合：**不想买服务器、不想让自己电脑长期开机**。部署后站点跑在平台侧，关掉电脑也能访问。

### 3.1 准备临时源码目录

部署包必须放在系统临时目录，且排除 `node_modules`、测试产物、`.git`：

```bash
temp_root="${TMPDIR:-/tmp}"
source_dir="$(mktemp -d "${temp_root%/}/trae-deploy.XXXXXX")"
cd /workspace/mahjong
cp -R package.json server shared web "$source_dir"/
```

### 3.2 写入三个部署文件

`build.sh`（把运行所需文件复制到产物目录，并做启动自检）：

```sh
#!/bin/sh
set -eu

mkdir -p dist
cp -R server shared web dist/
cp package.json dist/
cp run.sh dist/run.sh
chmod 755 dist/run.sh

test -f dist/server/index.js
test -f dist/web/index.html
```

`run.sh`（前台启动，端口固定与平台路由一致）：

```sh
#!/bin/sh
set -eu

export NODE_ENV=production
export PORT=3001
exec node server/index.js
```

`execution.json`：

```json
{
  "schema_version": 1,
  "build": {
    "runtime_key": "nodejs20",
    "build_script": "build.sh",
    "output_dir": "dist",
    "environment": {},
    "timeout_seconds": 600
  },
  "runtime": {
    "runtime_key": "nodejs20",
    "start_script": "run.sh",
    "port": 3001,
    "environment": {}
  }
}
```

```bash
chmod 755 "$source_dir/build.sh" "$source_dir/run.sh"
```

> `runtime.port` 必须等于服务真正监听的端口。本项目由 `run.sh` 固定 `PORT=3001`，所以写 `3001`。

### 3.3 建站（只需一次）

在 TRAE 中直接说「把这个项目部署到公网，所有人可见」，或使用「一键部署」插件自带的 CLI：

```bash
sh "<部署插件目录>/scripts/trae-deploy" sites create \
  --name "LoveLive 同人立直麻将" \
  --description "工作区 /workspace；应用目录 /workspace/mahjong；Love Live 同人立直麻将四人联机对战网页游戏；Node.js 单进程服务（HTTP + /ws WebSocket），入口 server/index.js。" \
  --access-policy public
```

- `public` = 所有人可见，朋友拿到链接即可玩；`private` = 仅自己可见。
- 返回的 `deploy_target_id` 就是站点 ID，后续更新都往这个站点发。

### 3.4 发布版本

```bash
sh "<部署插件目录>/scripts/trae-deploy" deployments create \
  --site-id <站点ID> \
  --title "首次部署" \
  --description "源码 /workspace/mahjong，入口 server/index.js，含 web 静态资源与 BGM。" \
  --type function-web \
  --source-dir "$source_dir" \
  --execution-config "$source_dir/execution.json" \
  --app-tags 189,167

sh "<部署插件目录>/scripts/trae-deploy" deployments wait --deployment-id <部署ID> --timeout-seconds 300
```

创建命令会自动打包、上传、构建并上线；`wait` 返回 `status = 9` 且 `wait_reason = terminal` 即成功。

### 3.5 上线验收

```bash
# 1) 首页
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://<域名>/

# 2) 健康检查
curl -s https://<域名>/health

# 3) 静态资源（应返回 200 与图片类型）
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' https://<域名>/assets/table-bg.png
```

WebSocket 必须单独验证（关键），保存为 `ws-check.mjs` 后运行：

```js
const ws = new WebSocket('wss://<域名>/ws?room=probe');
const t = setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 10000);
ws.onopen = () => ws.send(JSON.stringify({ type: 'ping' }));
ws.onmessage = (e) => { console.log('OK', e.data); clearTimeout(t); process.exit(0); };
ws.onerror = () => { console.log('WS_ERROR'); process.exit(1); };
```

浏览器实测：打开链接 → 填昵称 → 选牌手 → 进入牌桌，顶栏应显示「已连接」。

### 3.6 更新与回滚

- **更新**：改完代码重复 3.1 → 3.4（站点 ID 不变），域名与分享链接都不变；朋友无需重新收藏。
- **回滚**：对站点执行历史版本回滚即可（`deployments rollback --site-id <ID> --deployment-id <旧成功部署ID>`）。
- 站点容量：单站点上传包上限 250MB、每日出网额度 10GB，当前用量约 15.7MB。

---

## 4. 方式 B：Render / Railway / Zeabur 等 PaaS

适合：想用自己账号托管、需要美术资源热更新或自定义域名。

通用配置：

| 配置项 | 值 |
| --- | --- |
| Root Directory | `mahjong`（或仓库根目录） |
| Build Command | 留空（无依赖，无需构建） |
| Start Command | `node server/index.js` |
| 环境变量 | `PORT` 无需手填（平台注入）；如需固定可设 `PORT=3001` 并保证与平台端口配置一致 |
| 健康检查路径 | `/health` |
| 实例数 | **保持 1 个实例**（房间状态在进程内存，多实例会互不可见） |

以 Render 为例：

1. 新建 **Web Service**，连接代码仓库（或上传压缩包）。
2. Environment 选 `Node`，Build Command 留空，Start Command 填 `node server/index.js`。
3. 免费实例休眠后首次访问需等待冷启动；对局期间请勿让实例休眠。
4. 部署完成后用第 3.5 节的三条命令 + WebSocket 脚本验收。

> 注意：PaaS 的免费实例可能有请求超时或空闲断连策略，长时间放置的对局可能被断开。前端已做 2 秒自动重连，重连后会回到原座位；但若实例重启，房间会被清空（内存态）。

---

## 5. 方式 C：云服务器 + Docker + Caddy（最稳）

适合：有自己的轻量云服务器（1 核 1G 即可）、想要固定 IP / 自定义域名、长期稳定开房。

### 5.1 Dockerfile

```dockerfile
FROM node:20-alpine

WORKDIR /app
COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY web ./web

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

CMD ["node", "server/index.js"]
```

### 5.2 Caddyfile（自动申请 HTTPS，自动代理 WebSocket）

```
mahjong.example.com {
  encode zstd gzip
  reverse_proxy mahjong:3001
}
```

### 5.3 docker-compose.yml

```yaml
services:
  mahjong:
    build: .
    restart: unless-stopped
    environment:
      - PORT=3001

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  caddy_data:
  caddy_config:
```

### 5.4 上线命令

```bash
# 服务器上（已装 Docker 与 compose 插件）
git clone <仓库地址> mahjong && cd mahjong
docker compose up -d --build
docker compose logs -f mahjong     # 应看到「麻将服务已启动」
```

- 域名 A 记录指向服务器公网 IP，安全组/防火墙放行 80、443。
- 无域名时可直接用 `http://<公网IP>:3001` 访问（此时是 `ws://`，前端会自动适配），但建议套 HTTPS。
- 之后更新代码：`git pull && docker compose up -d --build`。

### 5.5 若用 Nginx 反代（替代 Caddy）

```nginx
server {
  listen 443 ssl http2;
  server_name mahjong.example.com;

  ssl_certificate     /etc/letsencrypt/live/mahjong.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/mahjong.example.com/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
  }
}
```

`Upgrade` / `Connection` 两行缺失会导致 WebSocket 握手失败。

---

## 6. 把游戏发给朋友

1. 自己先进房入座（房间号随意，例如 `lovelive`）。
2. 点击顶栏右上角 **「分享房间」**，复制邀请链接：
   `https://<域名>/?room=lovelive`
3. 把链接发到群里。朋友打开后房间号自动锁定为该房间，只需填昵称、选牌手，点「加入房间」即可入座。
4. 4 人坐满自动开局；每人 20 秒决策时间，超时自动摸切/过牌托管；掉线自动重连回原座位。

房间号规则：输入框最多 16 个字符，中英文均可；服务端最多保留 24 个字符；邀请链接会对房间号做 URL 编码。

---

## 7. 上线验收清单

| 检查项 | 期望结果 |
| --- | --- |
| 首页 | 200，`text/html`，能看到登录面板 |
| `/health` | `{"ok":true,...}` |
| `/assets/table-bg.png` | 200，约 286KB |
| `/assets/bgm/*.mp3` | 200，支持 Range（可拖动进度） |
| `wss://<域名>/ws?room=probe` | 握手成功，发 `{"type":"ping"}` 收到 `{"type":"pong"}` |
| 两个浏览器进同一房间 | 双方座位互相可见 |
| 手机浏览器 | 竖屏牌桌铺满、手牌不裁切、BGM 可静音 |

---

## 8. 常见问题

**页面能开，但一直「连接断开」/ 入座后没反应**
平台或反代未放行 WebSocket。检查：代理是否设置 `Upgrade`/`Connection`；平台是否声明支持 WS；是否有空闲超时（建议 ≥ 3600s）。

**朋友进了同一个房间号却看不到对方**
平台扩容出多个实例，各自持有不同内存房间。把实例数固定为 1（PaaS 关闭自动扩缩），或改用单机 Docker 部署。

**刷新页面后房间空了 / 掉线重连失败**
房间是纯内存态：进程重启、实例回收、平台长时间无访问都会清空。重新进房即可。需要持久化的话要额外接 Redis，属于后续改造。

**BGM 不播放**
浏览器要求用户交互后才能播放音频，点一下页面任意处即可；顶栏 ♪ 按钮可静音，状态记在 localStorage。

**手机上打不开全屏 / 有白边**
已用 `100dvh` 与安全区适配；如仍有异常，确认浏览器不是「桌面版网站」模式。

**上传/构建失败**
- 报端口不匹配：确认 `run.sh` 的 `PORT` 与 `execution.json` 的 `runtime.port` 一致（本项目均为 3001）。
- 报找不到入口：确认 `build.sh` 把 `server/`、`shared/`、`web/` 都复制进 `dist/`。
- 报体积超限：当前包约 15.7MB，若新增音频/立绘需注意单站 250MB 上限。

---

## 9. 安全与使用边界

- 目前**没有账号体系**，房间号即入口；知道链接的人都能进同一房间，适合朋友间娱乐，不建议公开传播房间链接。
- 无 HTTPS 时 WebSocket 走 `ws://`，部分网络环境会被拦截；正式分享请使用 HTTPS 站点。
- 房间与对局数据只存在内存，平台侧不落盘；请勿用于任何涉及真实财物的场景。
