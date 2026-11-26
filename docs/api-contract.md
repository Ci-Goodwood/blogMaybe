# blogMaybe API 契约（前后端共同遵守）

所有接口返回 JSON，`Content-Type: application/json`。成功形如 `{ "success": true, ... }`，失败形如 `{ "success": false, "msg": "中文提示", "error": "..." }`。
前端只依赖本契约，后端不得擅自改名/改字段。

## 认证与会话

- Session cookie（express-session + session-file-store），`httpOnly: true`，`sameSite: 'lax'`，`maxAge: 7 天`，登录成功后 `req.session.regenerate()` 再写 `isLogin=true`、`username`。
- 单账号：`src/user.json` 里 `{ "admin": { "username": "DMC", "salt": "...", "hash": "..." } }`，密码用 Node 内置 `crypto.scrypt`（salt 随机 16 字节 hex，scryptSync(password, salt, 64).toString('hex')）。初始密码由调用方脚本写入，后端只做校验。
- 登录失败限速：同 IP 10 分钟内最多 5 次失败，超限返回 429 `{success:false,msg:"尝试次数过多，请稍后再试"}`。
- 未登录访问写接口统一 401 `{success:false,msg:"未登录"}`。

### GET /api/me
返回 `{ success: true, data: { loggedIn: true|false, username: "DMC"|null } }`，不泄露任何其他信息。

### POST /api/login
body `{username, password}` → 成功 `{success:true,msg:"登录成功",data:{username}}`；失败 401 `{success:false,msg:"用户名或密码错误"}`；限速 429。
注意：密码明文提交（不要求前端 MD5），后端 scrypt 比对，用 `crypto.timingSafeEqual`。

### GET /api/logout
销毁 session，返回 `{success:true,msg:"已退出登录"}`。

### POST /api/account/password （需登录）
body `{oldPassword, newPassword}`。校验旧密码；新密码长度 8–64；成功写回 `src/user.json` 并返回 `{success:true,msg:"密码已更新"}`；旧密码错 403 `{success:false,msg:"原密码错误"}`。

## 文章

### GET /api/posts
返回 `{success:true,data:[{id,title,date,category,summary,content,updatedAt}]}`，按日期倒序。
### GET /api/posts?id=N
返回 `{success:true,data:{...post}}`；不存在 404 `{success:false,error:"文章不存在"}`。
### GET /api/search?kw=XXX
按标题/摘要/分类/正文做包含匹配（保留原 articleSearch 二叉树；空关键词返回全部），返回 `{success:true,data:[...]}`。
### POST /api/posts （需登录）
body `{title, category, summary, content}`。校验：标题 2–100 字、分类必填、摘要 10–300 字、content 非空。服务端对 content 做白名单净化（见「净化规则」）。返回 `{success:true,post:{...}}`。
### PUT /api/posts （需登录）
body `{id, title, category, summary, content}`，更新 `updatedAt`，返回 `{success:true,post}`。
### DELETE /api/posts （需登录）
body `{id}`（axios 用 `{data:{id}}`），返回 `{success:true,post}`。

## 留言 / 评论

留言是游客可见的公开数据，**永不返回 IP**。

### GET /api/comments?postId=N
- 带 `postId`：返回该文章下留言，按时间正序。
- 不带 `postId`：返回全站留言（留言板页用），按时间倒序，最多 200 条。
返回 `{success:true,data:[{id,postId|null,name,content,date}]}`。

### POST /api/comments
body `{postId|null, name, content, website}`（`website` 是蜜罐字段，非空视为机器人，直接 200 丢弃）。
校验：name 1–20 字（空则存「匿名」）、content 1–500 字；同 IP 10 分钟最多 3 条，超限 429 `{success:false,msg:"留言太频繁，请稍后再试"}`。返回 `{success:true,comment:{...}}`。content 按纯文本存储（前后端都不渲染 HTML）。

### DELETE /api/comments （需登录）
body `{id}`，返回 `{success:true}`。

## 图片上传

### POST /api/upload （需登录）
body `{filename, dataUrl}`，`dataUrl` 形如 `data:image/png;base64,...`。
- 只接受 png/jpeg/webp/gif；解码后 ≤ 5MB；
- 存到 `public/uploads/<时间戳>-<随机>.<ext>`；
- 返回 `{success:true,url:"/uploads/xxx.png"}`。
- 文件名只用于取扩展名，不落盘原名；禁止路径穿越。
- 另外提供静态路由 `GET /uploads/*`（public 目录已托管，无需额外实现，若上传目录在 public 外则由 express.static 提供）。

## 净化规则（content 入库前）

白名单标签：`h1 h2 h3 h4 p br strong b em i u s del blockquote pre code ul ol li a img figure figcaption hr table thead tbody tr th td div span`。
白名单属性：`href, src, alt, title, class, target, rel, width, height, loading`。
- `script/style/iframe/object/embed/form/input` 及所有 `on*` 属性一律删除；
- `href`/`src` 的 `javascript:`、`data:`（img 除外）协议删除；
- 代码块保持 `<pre><code class="language-xxx">` 结构。

## AI 对话

游客可用的站内 AI 助手，由后端代理转发到 OpenAI 兼容接口，**接口密钥只存在后端**，前端不直连。

### POST /api/chat
body `{messages:[{role:"user"|"assistant", content}], context?, stream?}`。
- `messages` 1–12 条、每条 ≤1000 字、合计 ≤6000 字，最后一条必须是 `user`；
- `context` 可选（≤120 字，一般是当前页面标题），会拼进系统提示；
- `stream` 默认 `true`：返回 `text/event-stream`，逐段 `data: {"delta":"..."}`，以 `data: [DONE]` 结束；中途失败给 `data: {"error":"..."}`；
- `stream:false`：一次性返回 `{success:true,data:{reply}}`，便于 curl 调试；
- 无 `messages` 等校验失败 400；上游不可用 502；超时 504；同 IP 10 分钟最多 15 次、同时最多 2 路，超限 429。

环境变量：`AI_API_BASE`（默认 `https://ai.goodwood-ci.asia/v1`）、`AI_API_KEY`、`AI_MODEL`（默认 `qwen`）、`AI_TIMEOUT_MS`（默认 45000）。

## 其它

- 404 JSON：`{success:false,error:"接口不存在"}`；页面由静态 404.html 兜底。
- 日志沿用 `src/logger.js`；登录、发布、删除、留言写 INFO 日志（不记录密码明文）。
- 所有时间字段格式 `YYYY-MM-DD`（date）或 ISO（updatedAt）。
- 不允许新增 npm 依赖（离线环境，node_modules 已装好 express/express-session/session-file-store/jsonwebtoken）。jsonwebtoken 可以不用。
