'use strict';

/**
 * 博客服务器核心（Express）。
 *
 * 契约见 docs/api-contract.md：
 * - 单管理员 Session 认证（scrypt + timingSafeEqual，登录失败限速）
 * - 文章 CRUD（写盘原子化 + 串行锁，content 白名单净化）
 * - 游客留言（IP 限速 + 蜜罐，公开数据不含 IP）
 * - 图片上传（base64 dataUrl -> public/uploads）
 * - 未匹配的 /api/* 返回 JSON 404
 *
 * JWT 相关死代码已全部移除，仅保留 Session-Cookie 一套认证。
 */

const express = require('express');
const session = require('express-session');
const FileStore = require('session-file-store')(session);
const fs = require('fs');
const path = require('path');

const config = require('./config');
const {
    systemLog,
    accessLog,
    cleanOldLogs,
    ensureLogDirs,
} = require('./logger');
const {
    needLogin,
    verifyCredentials,
    updatePassword,
    getAdminUsername,
    isLoginBlocked,
    recordLoginFailure,
    clearLoginFailures,
} = require('./auth');
const { searchArticle } = require('./articleSearch');
const postsStore = require('./posts');
const commentsStore = require('./comments');
const { handleUpload } = require('./uploads');
const { handleChatRequest } = require('./chat');

// Session 配置
const SESSION_COOKIE_NAME = 'connect.sid';
const SESSION_SECRET = process.env.SESSION_SECRET || 'blog-maybe-local-dev-secret-2026';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const SESSION_TTL_SECONDS = Math.floor(SESSION_MAX_AGE_MS / 1000);

// 全局服务配置，server.js 可外部覆盖 trustProxy
const SERVER_CONFIG = {
    port: 8080,
    webRoot: config.WEB_ROOT,
    trustProxy: true,
};

// 客户端 IP（trust proxy 开启时 req.ip 即真实 IP）
function clientIp(req) {
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

// 创建 Express 实例
function createApp() {
    config.ensureRuntimeDirs();
    ensureLogDirs();

    const app = express();
    app.disable('x-powered-by');
    // 代理信任配置（frp/cpolar/ngrok 内网穿透时获取真实客户端 IP）
    app.set('trust proxy', SERVER_CONFIG.trustProxy);

    // ===================== 访问日志（覆盖全部请求） =====================
    app.use((req, res, next) => {
        req._startTime = Date.now();
        res.on('finish', () => {
            const cost = Date.now() - req._startTime;
            const contentLength = Number(res.get('Content-Length')) || 0;
            accessLog(req, res.statusCode, contentLength, cost);
        });
        next();
    });

    // ===================== Session 会话 =====================
    const sessionStore = new FileStore({
        path: config.SESSIONS_DIR,
        ttl: SESSION_TTL_SECONDS,
        reapInterval: 3600,
        retries: 1,
        // session-file-store 默认 console.log；统一走 DEBUG 日志，避免污染测试输出
        logFn: (msg) => systemLog('DEBUG', String(msg)),
    });

    app.use(session({
        name: SESSION_COOKIE_NAME,
        secret: SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        store: sessionStore,
        cookie: {
            httpOnly: true,
            sameSite: 'lax',
            secure: false, // 本地 http 部署；若走 https 反向代理可自行改为 true
            maxAge: SESSION_MAX_AGE_MS,
            path: '/',
        },
    }));

    // JSON 请求体解析：上传 base64 图片需要 8mb 上限
    app.use(express.json({ limit: '8mb' }));

    // 根路径进入首页（访客默认看文章，不再强制去登录页）
    app.get('/', (req, res) => {
        res.redirect('/index.html');
    });

    // ===================== 认证与会话接口 =====================
    app.get('/api/me', (req, res) => {
        const loggedIn = !!(req.session && req.session.isLogin === true);
        res.json({
            success: true,
            data: {
                loggedIn,
                username: loggedIn ? (req.session.username || getAdminUsername() || null) : null,
            },
        });
    });

    app.post('/api/login', (req, res) => {
        const ip = clientIp(req);
        try {
            if (isLoginBlocked(ip)) {
                systemLog('WARNING', '登录尝试被限速', { ip });
                return res.status(429).json({ success: false, msg: '尝试次数过多，请稍后再试' });
            }

            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const username = typeof body.username === 'string' ? body.username : '';
            const password = typeof body.password === 'string' ? body.password : '';

            if (!username || !password) {
                recordLoginFailure(ip);
                systemLog('WARNING', '登录失败', { ip, username });
                return res.status(401).json({ success: false, msg: '用户名或密码错误' });
            }

            if (!verifyCredentials(username, password)) {
                recordLoginFailure(ip);
                systemLog('WARNING', '登录失败', { ip, username });
                return res.status(401).json({ success: false, msg: '用户名或密码错误' });
            }

            clearLoginFailures(ip);
            const adminName = getAdminUsername() || username;

            // 登录成功后重建 session，防会话固定攻击
            req.session.regenerate((regenErr) => {
                if (regenErr) {
                    systemLog('ERROR', '会话重建失败', { error: regenErr.message });
                    return res.status(500).json({ success: false, error: '会话创建失败' });
                }
                req.session.isLogin = true;
                req.session.username = adminName;
                req.session.save((saveErr) => {
                    if (saveErr) {
                        systemLog('ERROR', '会话保存失败', { error: saveErr.message });
                        return res.status(500).json({ success: false, error: '会话创建失败' });
                    }
                    systemLog('INFO', '管理员登录成功', { ip, username: adminName });
                    return res.json({
                        success: true,
                        msg: '登录成功',
                        data: { username: adminName },
                    });
                });
            });
        } catch (err) {
            systemLog('ERROR', '登录异常', { error: err.message });
            return res.status(500).json({ success: false, error: '服务器内部错误' });
        }
    });

    app.get('/api/logout', (req, res) => {
        req.session.destroy((err) => {
            if (err) {
                systemLog('ERROR', '退出登录失败', { error: err.message });
                return res.status(500).json({ success: false, msg: '退出登录失败' });
            }
            res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
            systemLog('INFO', '管理员退出登录', { ip: clientIp(req) });
            return res.json({ success: true, msg: '已退出登录' });
        });
    });

    app.post('/api/account/password', needLogin, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
            const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
            const adminName = req.session.username || getAdminUsername() || '';

            if (!oldPassword || !newPassword) {
                return res.status(400).json({ success: false, msg: '请填写原密码与新密码' });
            }

            if (!verifyCredentials(adminName, oldPassword)) {
                systemLog('WARNING', '修改密码失败：原密码错误', { ip: clientIp(req) });
                return res.status(403).json({ success: false, msg: '原密码错误' });
            }

            const newLength = Array.from(newPassword).length;
            if (newLength < 8 || newLength > 64) {
                return res.status(400).json({ success: false, msg: '新密码长度需为 8-64 位' });
            }

            updatePassword(newPassword);
            systemLog('INFO', '管理员密码已更新', { ip: clientIp(req) });
            return res.json({ success: true, msg: '密码已更新' });
        } catch (err) {
            systemLog('ERROR', '修改密码失败', { error: err.message });
            return res.status(500).json({ success: false, error: '密码更新失败' });
        }
    });

    // ===================== 文章接口 =====================
    app.get('/api/posts', (req, res) => {
        try {
            if (req.query.id !== undefined && req.query.id !== '') {
                const id = Number(req.query.id);
                if (!Number.isInteger(id)) {
                    return res.status(404).json({ success: false, error: '文章不存在' });
                }
                const post = postsStore.getPostById(id);
                if (!post) {
                    return res.status(404).json({ success: false, error: '文章不存在' });
                }
                return res.json({ success: true, data: post });
            }
            return res.json({ success: true, data: postsStore.listPosts() });
        } catch (err) {
            systemLog('ERROR', '读取文章列表失败', { error: err.message });
            return res.status(500).json({ success: false, error: '读取文章失败' });
        }
    });

    app.get('/api/search', (req, res) => {
        try {
            const keyword = typeof req.query.kw === 'string' ? req.query.kw : '';
            return res.json({ success: true, data: searchArticle(keyword) });
        } catch (err) {
            systemLog('ERROR', '文章搜索失败', { error: err.message });
            return res.status(500).json({ success: false, error: '搜索异常' });
        }
    });

    app.post('/api/posts', needLogin, async (req, res) => {
        try {
            const validation = postsStore.validatePostInput(req.body);
            if (!validation.ok) {
                return res.status(400).json({ success: false, msg: validation.msg });
            }
            const post = await postsStore.createPost(validation.value);
            systemLog('INFO', '新文章已发布', {
                id: post.id,
                title: post.title,
                ip: clientIp(req),
                username: req.session.username,
            });
            return res.json({ success: true, post });
        } catch (err) {
            systemLog('ERROR', '发布文章失败', { error: err.message });
            return res.status(500).json({ success: false, error: '文章保存失败' });
        }
    });

    app.put('/api/posts', needLogin, async (req, res) => {
        try {
            const id = Number(req.body && req.body.id);
            if (!Number.isInteger(id)) {
                return res.status(404).json({ success: false, error: '文章不存在' });
            }
            const validation = postsStore.validatePostInput(req.body);
            if (!validation.ok) {
                return res.status(400).json({ success: false, msg: validation.msg });
            }
            const result = await postsStore.updatePost(id, validation.value);
            if (!result.ok) {
                return res.status(404).json({ success: false, error: '文章不存在' });
            }
            systemLog('INFO', '文章已更新', {
                id: result.post.id,
                title: result.post.title,
                ip: clientIp(req),
                username: req.session.username,
            });
            return res.json({ success: true, post: result.post });
        } catch (err) {
            systemLog('ERROR', '更新文章失败', { error: err.message });
            return res.status(500).json({ success: false, error: '文章保存失败' });
        }
    });

    app.delete('/api/posts', needLogin, async (req, res) => {
        try {
            const id = Number(req.body && req.body.id);
            if (!Number.isInteger(id)) {
                return res.status(404).json({ success: false, error: '文章不存在' });
            }
            const result = await postsStore.deletePost(id);
            if (!result.ok) {
                return res.status(404).json({ success: false, error: '文章不存在' });
            }
            systemLog('INFO', '文章已删除', {
                id: result.post.id,
                title: result.post.title,
                ip: clientIp(req),
                username: req.session.username,
            });
            return res.json({ success: true, post: result.post });
        } catch (err) {
            systemLog('ERROR', '删除文章失败', { error: err.message });
            return res.status(500).json({ success: false, error: '文章删除失败' });
        }
    });

    // ===================== 留言接口 =====================
    app.get('/api/comments', (req, res) => {
        try {
            let postId = null;
            if (req.query.postId !== undefined && req.query.postId !== '') {
                const parsed = Number(req.query.postId);
                if (!Number.isInteger(parsed)) {
                    return res.status(400).json({ success: false, msg: '文章 ID 无效' });
                }
                postId = parsed;
            }
            return res.json({ success: true, data: commentsStore.listComments(postId) });
        } catch (err) {
            systemLog('ERROR', '读取留言失败', { error: err.message });
            return res.status(500).json({ success: false, error: '读取留言失败' });
        }
    });

    app.post('/api/comments', async (req, res) => {
        try {
            const ip = clientIp(req);
            const result = await commentsStore.addComment(req.body, ip);
            if (!result.ok) {
                return res.status(result.status || 400).json({ success: false, msg: result.msg });
            }
            // 蜜罐命中：静默丢弃，不落库、不记日志
            if (result.honeypot) {
                return res.json({ success: true });
            }
            systemLog('INFO', '收到新留言', {
                id: result.comment.id,
                postId: result.comment.postId,
                ip,
            });
            return res.json({ success: true, comment: result.comment });
        } catch (err) {
            systemLog('ERROR', '留言保存失败', { error: err.message });
            return res.status(500).json({ success: false, error: '留言保存失败' });
        }
    });

    app.delete('/api/comments', needLogin, async (req, res) => {
        try {
            const id = Number(req.body && req.body.id);
            if (!Number.isInteger(id)) {
                return res.status(404).json({ success: false, error: '留言不存在' });
            }
            const result = await commentsStore.deleteComment(id);
            if (!result.ok) {
                return res.status(404).json({ success: false, error: '留言不存在' });
            }
            systemLog('INFO', '留言已删除', {
                id: result.comment.id,
                ip: clientIp(req),
                username: req.session.username,
            });
            return res.json({ success: true });
        } catch (err) {
            systemLog('ERROR', '删除留言失败', { error: err.message });
            return res.status(500).json({ success: false, error: '留言删除失败' });
        }
    });

    // ===================== 图片上传 =====================
    app.post('/api/upload', needLogin, (req, res) => {
        try {
            const result = handleUpload(req.body);
            if (!result.ok) {
                return res.status(result.status || 400).json({ success: false, msg: result.msg });
            }
            systemLog('INFO', '图片上传成功', {
                filename: result.filename,
                size: result.size,
                ip: clientIp(req),
                username: req.session.username,
            });
            return res.json({ success: true, url: result.url });
        } catch (err) {
            systemLog('ERROR', '图片上传失败', { error: err.message });
            return res.status(500).json({ success: false, error: '图片上传失败' });
        }
    });

    // ===================== AI 对话（游客可用，IP 限速） =====================
    app.post('/api/chat', (req, res) => handleChatRequest(req, res, clientIp(req)));

    // ===================== 未匹配的 API：JSON 404 =====================
    app.use('/api', (req, res) => {
        res.status(404).json({ success: false, error: '接口不存在' });
    });

    // ===================== 静态资源托管 =====================
    // 上传目录单独托管（即使 BLOG_UPLOADS_DIR 不在 public 下也能访问）
    app.use(config.UPLOADS_URL_PREFIX, express.static(config.UPLOADS_DIR, { maxAge: 0 }));

    // public 目录
    app.use(express.static(SERVER_CONFIG.webRoot, { maxAge: 0 }));

    // ===================== 页面 404 =====================
    app.use((req, res) => {
        systemLog('DEBUG', '资源未找到', { path: req.path, ip: clientIp(req) });
        const notFoundPage = path.join(SERVER_CONFIG.webRoot, '404.html');
        try {
            const html = fs.readFileSync(notFoundPage, 'utf8');
            return res.status(404).type('html').send(html);
        } catch (err) {
            return res.status(404).json({ success: false, error: '接口不存在' });
        }
    });

    // ===================== 统一错误处理 =====================
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        systemLog('ERROR', '请求处理异常', {
            url: req.originalUrl,
            error: err && err.message ? err.message : String(err),
        });
        if (err && err.type === 'entity.too.large') {
            return res.status(413).json({ success: false, msg: '请求体过大' });
        }
        if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
            return res.status(400).json({ success: false, msg: '请求体格式错误' });
        }
        return res.status(500).json({ success: false, error: '服务器内部错误' });
    });

    return app;
}

// 启动服务函数，对外暴露
function startServer(port) {
    port = port || SERVER_CONFIG.port;
    config.ensureRuntimeDirs();
    ensureLogDirs();
    cleanOldLogs();

    const app = createApp();
    const server = app.listen(port, () => {
        systemLog('INFO', '服务器启动', { port, root: SERVER_CONFIG.webRoot });
        console.log('\n访问地址: http://localhost:' + port);
        console.log('数据目录: ' + config.DATA_DIR);
        console.log('日志目录: ' + config.LOG_DIR + '\n');
    });

    // 优雅关闭信号
    process.on('SIGINT', () => {
        systemLog('INFO', '服务器正在关闭...');
        server.close(() => {
            systemLog('INFO', '服务器已关闭');
            process.exit(0);
        });
    });

    // 全局异常捕获
    process.on('uncaughtException', (err) => {
        systemLog('ERROR', '未捕获的异常', { error: err.message, stack: err.stack });
    });
    process.on('unhandledRejection', (reason) => {
        systemLog('ERROR', '未处理的 Promise 拒绝', { reason: String(reason) });
    });

    return { app, server };
}

module.exports = {
    SERVER_CONFIG,
    createApp,
    startServer,
};
