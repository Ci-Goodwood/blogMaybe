# DMC · 我的博客

一个单管理员的个人博客。包豪斯纸色风格，原生 HTML/CSS/JS 前端 + Node.js/Express 后端，数据存在 JSON 文件里，不需要数据库。

- **游客**：看文章、看关于、在留言板留言（免登录）
- **站长**：登录后写/改/删文章、管理留言、改密码
- **文章**：支持标题、段落、引用、列表、表格、代码块（高亮 + 复制）、图片（上传 + 灯箱）
- **动效**：首屏启动动画、页面转场、骨架屏、滚动显现、阅读进度

## 快速开始

需要 Node.js 18+（开发环境实测 Node 24）。

```bash
cd blogMaybe
npm install            # 只装 express / express-session / session-file-store
node server.js         # 默认 http://localhost:8080
```

带参数：

```bash
node server.js -p 8787 --trust-proxy      # 内网穿透 / 反代时用 --trust-proxy
node server.js --no-trust-proxy           # 只在本机局域网直连时
```

打开 <http://localhost:8080> 即是首页，`/login.html` 是登录页。

## 账号

- 用户名：`DMC`
- 初始密码：`cbrxwbfpyhxlcy88`
- 改密码：登录后进 `/user.html`（用户中心）→ 账号设置，或运行 `node scripts/set-password.js 新密码`
- 口令以 `scrypt` 哈希 + 随机 salt 存在 `src/user.json`，不是明文

## 目录结构

```text
blogMaybe/
├─ server.js                 入口（端口、日志级别、代理信任）
├─ src/
│  ├─ server-core.js         路由装配、静态托管、会话
│  ├─ auth.js                登录校验、限速、needLogin 中间件
│  ├─ config.js              路径与常量
│  ├─ posts.js               文章读写（原子写 + 串行队列）
│  ├─ comments.js            留言读写（限速、蜜罐）
│  ├─ uploads.js             图片搬运上传（base64 → public/uploads）
│  ├─ sanitize.js            HTML 白名单净化
│  ├─ articleSearch.js       搜索
│  ├─ store.js / logger.js   数据工具 / 日志
│  └─ user.json              管理员账号（salt + hash）
├─ public/
│  ├─ index.html             首页（文章列表 / 搜索 / 分类 / 分页）
│  ├─ article.html           文章详情（目录 / 代码高亮 / 灯箱 / 留言）
│  ├─ write.html             写文章（工具栏 / 实时预览 / 图片上传 / 草稿）
│  ├─ guestbook.html         留言板
│  ├─ about.html             关于
│  ├─ login.html             登录（仅站长）
│  ├─ user.html              用户中心（我的文章 / 改密码 / 退出）
│  ├─ 404.html
│  ├─ css/  js/  vendor/  img/  icon/  data/  uploads/
└─ scripts/                  辅助脚本（设密码、备份数据）
```

## 数据与备份

- 文章：`public/data/posts.json`
- 留言：`public/data/comments.json`（首次写入时创建）
- 上传图片：`public/uploads/`
- 运行日志：`logs/`（访问日志 / 系统日志，按天分割）
- 会话：`sessions/`（可随时删除，所有人退登）

备份只需要拷 `public/data/` 和 `public/uploads/`。`scripts/backup.js` 会把它们打成一个带时间戳的目录。

## 部署

### 方式一：本机 + Cloudflare Tunnel

```bash
node server.js -p 3000 --trust-proxy
cloudflared tunnel run <隧道名>     # 把 gczyws.xyz 指到 localhost:3000
```

### 方式二：手机 Termux

```bash
pkg install nodejs
cd ~/blogMaybe && npm install --omit=dev
node server.js -p 8080 --trust-proxy &
cloudflared tunnel run <隧道名>
```

手机锁屏 / 断网站点就会掉线，长期跑建议换常开机器。

## 安全说明

- 单账号、无注册入口；所有写接口服务端都有登录校验
- 登录失败限速（同 IP 10 分钟 5 次）
- 留言限速（同 IP 10 分钟 3 条）+ 蜜罐字段，留言按纯文本存取
- 文章 HTML 入库前过白名单净化（`script`、`on*` 事件、危险协议全删）
- 上传只收 png/jpeg/webp/gif，≤5MB，文件名随机
- 公开接口不返回访客 IP

## 常见问题

**登录一直提示密码错误？** 用 `node scripts/set-password.js <新密码>` 直接重置，然后重启服务。

**端口被占用？** `node server.js -p 8787`。

**想换站点名/图标？** 改各页面里的 `brand__name`、`<title>` 和 `public/icon/favicon.ico`。

**数据结构？**

```json
// posts.json
[{ "id": 1, "title": "", "date": "2026-07-19", "category": "", "summary": "", "content": "<p>HTML</p>" }]

// comments.json
[{ "id": 1, "postId": 1, "name": "匿名", "content": "纯文本", "date": "2026-11-09T..." }]
```
