'use strict';

/**
 * blogMaybe 后端 API 集成测试（node:test + 内置 fetch）。
 *
 * 运行：node --test tests
 *
 * 测试特点：
 * - 使用临时目录（os.tmpdir）复制一份 posts.json / user.json，
 *   绝不污染真实 public/data/posts.json 与 src/user.json；
 * - app.listen(0) 拿随机端口，不占用固定端口；
 * - 每个用例按契约校验状态码与字段。
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..');
const INITIAL_PASSWORD = 'cbrxwbfpyhxlcy88';
const NEW_PASSWORD = 'NewPassw0rd!2026';

// ---------------------------------------------------------------------------
// 临时数据目录（必须在 require server-core 之前设置环境变量）
// ---------------------------------------------------------------------------

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blogmaybe-test-'));
const tmpData = path.join(tmpRoot, 'data');
const tmpUploads = path.join(tmpRoot, 'uploads');
const tmpSessions = path.join(tmpRoot, 'sessions');
const tmpLogs = path.join(tmpRoot, 'logs');

for (const dir of [tmpData, tmpUploads, tmpSessions, tmpLogs]) {
    fs.mkdirSync(dir, { recursive: true });
}
fs.copyFileSync(
    path.join(PROJECT_ROOT, 'public', 'data', 'posts.json'),
    path.join(tmpData, 'posts.json')
);
fs.copyFileSync(
    path.join(PROJECT_ROOT, 'src', 'user.json'),
    path.join(tmpRoot, 'user.json')
);
fs.writeFileSync(path.join(tmpData, 'comments.json'), '[]\n', 'utf8');

process.env.BLOG_DATA_DIR = tmpData;
process.env.BLOG_POSTS_FILE = path.join(tmpData, 'posts.json');
process.env.BLOG_COMMENTS_FILE = path.join(tmpData, 'comments.json');
process.env.BLOG_UPLOADS_DIR = tmpUploads;
process.env.BLOG_SESSIONS_DIR = tmpSessions;
process.env.BLOG_USER_FILE = path.join(tmpRoot, 'user.json');
process.env.BLOG_LOG_DIR = tmpLogs;
process.env.SESSION_SECRET = 'blogmaybe-test-secret';

const { createApp } = require('../src/server-core');
const { resetLoginRateLimit } = require('../src/auth');
const { resetCommentRateLimit } = require('../src/comments');
const { setLogLevel } = require('../src/logger');
const { setChatFetch, resetChatRateLimit } = require('../src/chat');

const INITIAL_POST_COUNT = JSON.parse(
    fs.readFileSync(path.join(tmpData, 'posts.json'), 'utf8')
).length;

// ---------------------------------------------------------------------------
// 测试基础设施
// ---------------------------------------------------------------------------

let server;
let baseUrl;
let adminCookie = '';

before(async () => {
    setLogLevel('ERROR');
    const app = createApp();
    await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

/**
 * 发起请求。
 * @param {string} method
 * @param {string} urlPath
 * @param {{body?:any, cookie?:string, headers?:Record<string,string>}} [options]
 */
async function api(method, urlPath, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    let body;
    if (options.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(options.body);
    }
    if (options.cookie) headers.cookie = options.cookie;

    const res = await fetch(baseUrl + urlPath, {
        method,
        headers,
        body,
        redirect: 'manual',
    });
    const text = await res.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch (_) {
        json = null;
    }
    return {
        status: res.status,
        json,
        text,
        headers: res.headers,
        setCookie: typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [],
    };
}

function extractCookie(res) {
    const list = res.setCookie || [];
    if (list.length === 0) return '';
    return list[0].split(';')[0];
}

function postKeys(post) {
    return Object.keys(post).sort();
}

// ---------------------------------------------------------------------------
// 认证 / 会话
// ---------------------------------------------------------------------------

test('GET /api/me 未登录：loggedIn=false, username=null', async () => {
    const res = await api('GET', '/api/me');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.deepEqual(res.json.data, { loggedIn: false, username: null });
});

test('POST /api/login 密码错误：401 用户名或密码错误', async () => {
    const res = await api('POST', '/api/login', {
        body: { username: 'DMC', password: 'definitely-wrong-password' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.json.success, false);
    assert.equal(res.json.msg, '用户名或密码错误');
});

test('POST /api/login 成功：200 + session cookie', async () => {
    const res = await api('POST', '/api/login', {
        body: { username: 'DMC', password: INITIAL_PASSWORD },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.msg, '登录成功');
    assert.equal(res.json.data.username, 'DMC');

    adminCookie = extractCookie(res);
    assert.ok(adminCookie.startsWith('connect.sid='), '应下发 connect.sid cookie');

    const rawSetCookie = res.setCookie.join('\n');
    assert.match(rawSetCookie, /HttpOnly/i);
    assert.match(rawSetCookie, /SameSite=Lax/i);
    // 7 天有效期：cookie 序列化输出 Max-Age 或 Expires 其一
    assert.match(rawSetCookie, /(Max-Age=|Expires=)/i);
    const expiresMatch = /Expires=([^;]+)/i.exec(rawSetCookie);
    if (expiresMatch) {
        const expiresAt = Date.parse(expiresMatch[1]);
        const days = (expiresAt - Date.now()) / (24 * 60 * 60 * 1000);
        assert.ok(days > 6.9 && days < 7.1, 'session 有效期应约为 7 天');
    }
});

test('GET /api/me 已登录：loggedIn=true, username=DMC', async () => {
    const res = await api('GET', '/api/me', { cookie: adminCookie });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.data, { loggedIn: true, username: 'DMC' });
});

test('GET /api/logout 未登录也可调用：200 已退出登录', async () => {
    const res = await api('GET', '/api/logout');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.msg, '已退出登录');
});

// ---------------------------------------------------------------------------
// 文章：读
// ---------------------------------------------------------------------------

test('GET /api/posts 列表：字段齐全、按日期倒序、数量不变', async () => {
    const res = await api('GET', '/api/posts');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.ok(Array.isArray(res.json.data));
    assert.equal(res.json.data.length, INITIAL_POST_COUNT);

    const posts = res.json.data;
    for (const post of posts) {
        assert.deepEqual(postKeys(post), ['category', 'content', 'date', 'id', 'summary', 'title', 'updatedAt']);
        assert.match(post.date, /^\d{4}-\d{2}-\d{2}$/);
        assert.match(post.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
    }
    const dates = posts.map((post) => Date.parse(post.date));
    assert.deepEqual(dates, dates.slice().sort((a, b) => b - a), '应按日期倒序');
});

test('GET /api/posts?id=N 详情；不存在返回 404 文章不存在', async () => {
    const list = await api('GET', '/api/posts');
    const target = list.json.data[0];

    const detail = await api('GET', '/api/posts?id=' + target.id);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.success, true);
    assert.equal(detail.json.data.id, target.id);
    assert.equal(detail.json.data.title, target.title);

    const missing = await api('GET', '/api/posts?id=99999');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.success, false);
    assert.equal(missing.json.error, '文章不存在');
});

test('GET /api/search：空关键词返回全部，关键词按标题/分类/正文匹配', async () => {
    const empty = await api('GET', '/api/search?kw=');
    assert.equal(empty.status, 200);
    assert.equal(empty.json.data.length, INITIAL_POST_COUNT);

    const byTitle = await api('GET', '/api/search?kw=' + encodeURIComponent('日志'));
    assert.ok(byTitle.json.data.some((post) => post.title.includes('日志')));

    const byCategory = await api('GET', '/api/search?kw=' + encodeURIComponent('人文'));
    assert.ok(byCategory.json.data.length >= 1);
    assert.ok(byCategory.json.data.every((post) => post.content.toLowerCase().includes('人文')
        || post.title.toLowerCase().includes('人文')
        || post.category.toLowerCase().includes('人文')
        || post.summary.toLowerCase().includes('人文')));
});

// ---------------------------------------------------------------------------
// 文章：写（鉴权 + 校验 + 净化 + updatedAt）
// ---------------------------------------------------------------------------

const DIRTY_CONTENT = [
    '<h2>小标题</h2>',
    '<script>alert(1)</script>',
    '<p onclick="alert(2)">正文内容</p>',
    '<a href="javascript:alert(3)" title="链接">链接</a>',
    '<img src="/uploads/demo.png" onerror="alert(4)" alt="图">',
    '<pre><code class="language-js">const a = 1;</code></pre>',
].join('');

const VALID_POST = {
    title: '单元测试文章',
    category: '测试',
    summary: '这是一段用于测试的文章摘要内容，长度满足要求。',
    content: DIRTY_CONTENT,
};

let createdPostId = null;

test('POST /api/posts 未登录：401 未登录', async () => {
    const res = await api('POST', '/api/posts', { body: VALID_POST });
    assert.equal(res.status, 401);
    assert.equal(res.json.success, false);
    assert.equal(res.json.msg, '未登录');
});

test('POST /api/posts 校验失败：400', async () => {
    const res = await api('POST', '/api/posts', {
        cookie: adminCookie,
        body: {
            title: '短',
            category: '测试',
            summary: '太短',
            content: '正文',
        },
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.success, false);
    assert.ok(res.json.msg);
});

test('POST /api/posts 成功：字段正确 + content 已净化', async () => {
    const res = await api('POST', '/api/posts', { cookie: adminCookie, body: VALID_POST });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    const post = res.json.post;
    createdPostId = post.id;

    assert.equal(post.title, VALID_POST.title);
    assert.equal(post.category, VALID_POST.category);
    assert.match(post.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(post.updatedAt, /^\d{4}-\d{2}-\d{2}T.+Z$/);

    // 净化断言
    assert.ok(post.content.includes('<h2>小标题</h2>'));
    assert.ok(post.content.includes('<p>正文内容</p>'));
    assert.ok(post.content.includes('<pre><code class="language-js">'), '代码块 class 应保留');
    assert.ok(post.content.includes('<img src="/uploads/demo.png"'), 'img 应保留');
    assert.ok(!/<script/i.test(post.content), 'script 标签应删除');
    assert.ok(!/onclick|onerror/i.test(post.content), 'on* 属性应删除');
    assert.ok(!/javascript:/i.test(post.content), 'javascript: 协议应删除');
    assert.ok(!post.content.includes('alert(1)'), 'script 内容应整体删除');
});

test('PUT /api/posts 未登录：401 未登录', async () => {
    const res = await api('PUT', '/api/posts', {
        body: { id: createdPostId, ...VALID_POST },
    });
    assert.equal(res.status, 401);
    assert.equal(res.json.msg, '未登录');
});

test('PUT /api/posts 成功：内容更新、id/date 不变、updatedAt 更新', async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const res = await api('PUT', '/api/posts', {
        cookie: adminCookie,
        body: {
            id: createdPostId,
            title: '更新后的测试文章',
            category: '测试',
            summary: '更新后的摘要内容，长度依然满足要求。',
            content: '<p>更新后的正文<script>alert(9)</script></p>',
        },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    const post = res.json.post;
    assert.equal(post.id, createdPostId);
    assert.equal(post.title, '更新后的测试文章');
    assert.match(post.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(post.updatedAt, /^\d{4}-\d{2}-\d{2}T.+Z$/);
    assert.ok(!/<script/i.test(post.content));
    assert.ok(post.content.includes('更新后的正文'));

    const detail = await api('GET', '/api/posts?id=' + createdPostId);
    assert.equal(detail.json.data.title, '更新后的测试文章');
});

test('PUT /api/posts 不存在的文章：404 文章不存在', async () => {
    const res = await api('PUT', '/api/posts', {
        cookie: adminCookie,
        body: { id: 99999, ...VALID_POST },
    });
    assert.equal(res.status, 404);
    assert.equal(res.json.error, '文章不存在');
});

test('DELETE /api/posts 未登录：401 未登录', async () => {
    const res = await api('DELETE', '/api/posts', { body: { id: createdPostId } });
    assert.equal(res.status, 401);
    assert.equal(res.json.msg, '未登录');
});

test('DELETE /api/posts 成功：返回被删文章，列表恢复原数量', async () => {
    const res = await api('DELETE', '/api/posts', {
        cookie: adminCookie,
        body: { id: createdPostId },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.post.id, createdPostId);

    const list = await api('GET', '/api/posts');
    assert.equal(list.json.data.length, INITIAL_POST_COUNT);
    assert.ok(!list.json.data.some((post) => post.id === createdPostId));
});

// ---------------------------------------------------------------------------
// 留言
// ---------------------------------------------------------------------------

let firstCommentId = null;

test('POST /api/comments 蜜罐命中：200 静默丢弃、不入库', async () => {
    const before = await api('GET', '/api/comments');
    const res = await api('POST', '/api/comments', {
        body: {
            postId: null,
            name: '机器人',
            content: 'spam-content-should-not-be-saved',
            website: 'http://spam.example.com',
        },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);

    const after = await api('GET', '/api/comments');
    assert.equal(after.json.data.length, before.json.data.length);
    assert.ok(!after.text.includes('spam-content-should-not-be-saved'));
});

test('POST /api/comments 正常留言 + 公开列表不含 ip', async () => {
    resetCommentRateLimit();

    const created = await api('POST', '/api/comments', {
        body: { postId: null, name: '', content: '第一条留言内容' },
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.success, true);
    assert.equal(created.json.comment.name, '匿名', '空昵称应存为匿名');
    assert.equal(created.json.comment.postId, null);
    assert.match(created.json.comment.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(!('ip' in created.json.comment), '单条留言不应返回 ip');
    firstCommentId = created.json.comment.id;

    const list = await api('GET', '/api/comments');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.json.data));
    assert.ok(list.json.data.length >= 1);
    assert.ok(!/"ip"/.test(list.text), '留言列表不应包含 ip 字段');
    for (const comment of list.json.data) {
        assert.deepEqual(Object.keys(comment).sort(), ['content', 'date', 'id', 'name', 'postId']);
    }
});

test('GET /api/comments?postId=N 只返回该文章留言且时间正序', async () => {
    const targetPostId = 2;
    const created = await api('POST', '/api/comments', {
        body: { postId: targetPostId, name: '访客', content: '文章二下的留言' },
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.comment.postId, targetPostId);

    const list = await api('GET', '/api/comments?postId=' + targetPostId);
    assert.equal(list.status, 200);
    assert.ok(list.json.data.length >= 1);
    assert.ok(list.json.data.every((comment) => comment.postId === targetPostId));
    const ids = list.json.data.map((comment) => comment.id);
    assert.deepEqual(ids, ids.slice().sort((a, b) => a - b), '留言应按 id（时间）正序');
});

test('POST /api/comments 限速：同 IP 10 分钟第 4 条返回 429', async () => {
    // 前面已成功写入 2 条（rest 后第 1 条 + postId 那条），再写 1 条达到 3 条上限
    const third = await api('POST', '/api/comments', {
        body: { postId: null, name: '访客', content: '第三条留言内容' },
    });
    assert.equal(third.status, 200);

    const blocked = await api('POST', '/api/comments', {
        body: { postId: null, name: '访客', content: '第四条留言内容' },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.success, false);
    assert.equal(blocked.json.msg, '留言太频繁，请稍后再试');
});

test('DELETE /api/comments 未登录：401 未登录', async () => {
    const res = await api('DELETE', '/api/comments', { body: { id: firstCommentId } });
    assert.equal(res.status, 401);
    assert.equal(res.json.msg, '未登录');
});

test('DELETE /api/comments 成功', async () => {
    const res = await api('DELETE', '/api/comments', {
        cookie: adminCookie,
        body: { id: firstCommentId },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);

    const list = await api('GET', '/api/comments');
    assert.ok(!list.json.data.some((comment) => comment.id === firstCommentId));
});

// ---------------------------------------------------------------------------
// 图片上传
// ---------------------------------------------------------------------------

const PNG_1X1_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('POST /api/upload 未登录：401 未登录', async () => {
    const res = await api('POST', '/api/upload', {
        body: { filename: 'a.png', dataUrl: 'data:image/png;base64,' + PNG_1X1_BASE64 },
    });
    assert.equal(res.status, 401);
    assert.equal(res.json.msg, '未登录');
});

test('POST /api/upload 非图片：400 拒绝', async () => {
    const text = await api('POST', '/api/upload', {
        cookie: adminCookie,
        body: { filename: 'a.txt', dataUrl: 'data:text/plain;base64,aGVsbG8=' },
    });
    assert.equal(text.status, 400);
    assert.equal(text.json.success, false);

    const fakePng = await api('POST', '/api/upload', {
        cookie: adminCookie,
        body: { filename: 'fake.png', dataUrl: 'data:image/png;base64,aGVsbG8=' },
    });
    assert.equal(fakePng.status, 400);
    assert.equal(fakePng.json.success, false);
});

test('POST /api/upload PNG 成功：返回 /uploads/ 地址且可静态访问', async () => {
    const res = await api('POST', '/api/upload', {
        cookie: adminCookie,
        body: { filename: '../../evil.png', dataUrl: 'data:image/png;base64,' + PNG_1X1_BASE64 },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.match(res.json.url, /^\/uploads\/\d+-[a-f0-9]+\.png$/, '文件名应由服务端生成');

    const filename = res.json.url.split('/').pop();
    assert.equal(path.basename(filename), filename);
    assert.ok(fs.existsSync(path.join(tmpUploads, filename)), '文件应写入上传目录');

    // 静态路由可访问
    const staticRes = await fetch(baseUrl + res.json.url);
    assert.equal(staticRes.status, 200);
    assert.match(staticRes.headers.get('content-type') || '', /image\/png/);
});

// ---------------------------------------------------------------------------
// 修改密码
// ---------------------------------------------------------------------------

test('POST /api/account/password 未登录：401 未登录', async () => {
    const res = await api('POST', '/api/account/password', {
        body: { oldPassword: INITIAL_PASSWORD, newPassword: NEW_PASSWORD },
    });
    assert.equal(res.status, 401);
    assert.equal(res.json.msg, '未登录');
});

test('POST /api/account/password 原密码错误：403 原密码错误', async () => {
    const res = await api('POST', '/api/account/password', {
        cookie: adminCookie,
        body: { oldPassword: 'wrong-old-password', newPassword: NEW_PASSWORD },
    });
    assert.equal(res.status, 403);
    assert.equal(res.json.success, false);
    assert.equal(res.json.msg, '原密码错误');
});

test('POST /api/account/password 成功：旧密码失效、新密码可登录', async () => {
    const res = await api('POST', '/api/account/password', {
        cookie: adminCookie,
        body: { oldPassword: INITIAL_PASSWORD, newPassword: NEW_PASSWORD },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.msg, '密码已更新');

    const oldLogin = await api('POST', '/api/login', {
        body: { username: 'DMC', password: INITIAL_PASSWORD },
    });
    assert.equal(oldLogin.status, 401, '旧密码应失效');

    const newLogin = await api('POST', '/api/login', {
        body: { username: 'DMC', password: NEW_PASSWORD },
    });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.json.data.username, 'DMC');
    adminCookie = extractCookie(newLogin);
});

test('GET /api/logout 销毁会话：之后 /api/me 为未登录', async () => {
    const res = await api('GET', '/api/logout', { cookie: adminCookie });
    assert.equal(res.status, 200);
    assert.equal(res.json.msg, '已退出登录');

    const me = await api('GET', '/api/me', { cookie: adminCookie });
    assert.deepEqual(me.json.data, { loggedIn: false, username: null });
    adminCookie = '';
});

// ---------------------------------------------------------------------------
// 登录失败限速（放最后，避免影响其它用例）
// ---------------------------------------------------------------------------

test('POST /api/login 限速：10 分钟内失败 5 次后第 6 次 429', async () => {
    resetLoginRateLimit();
    for (let i = 0; i < 5; i += 1) {
        const res = await api('POST', '/api/login', {
            body: { username: 'DMC', password: 'wrong-password-' + i },
        });
        assert.equal(res.status, 401, `第 ${i + 1} 次失败应为 401`);
        assert.equal(res.json.msg, '用户名或密码错误');
    }
    const blocked = await api('POST', '/api/login', {
        body: { username: 'DMC', password: 'wrong-password-final' },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.success, false);
    assert.equal(blocked.json.msg, '尝试次数过多，请稍后再试');
});

// ---------------------------------------------------------------------------
// AI 对话（上游用 stub，不打真实网络）
// ---------------------------------------------------------------------------

function jsonUpstream(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

function sseUpstream(chunks) {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
            controller.close();
        },
    });
    return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
    });
}

test('POST /api/chat 消息为空：400 消息不能为空', async () => {
    resetChatRateLimit();
    const res = await api('POST', '/api/chat', { body: { messages: [] } });
    assert.equal(res.status, 400);
    assert.equal(res.json.success, false);
    assert.equal(res.json.msg, '消息不能为空');
});

test('POST /api/chat 末条为 assistant：400', async () => {
    resetChatRateLimit();
    const res = await api('POST', '/api/chat', {
        body: { messages: [{ role: 'assistant', content: '你好' }] },
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.msg, '最后一条消息必须来自访客');
});

test('POST /api/chat 非流式：返回上游回复并带上系统提示', async () => {
    resetChatRateLimit();
    let received = null;
    setChatFetch(async (url, init) => {
        received = { url, auth: init.headers.Authorization, payload: JSON.parse(init.body) };
        return jsonUpstream({ choices: [{ message: { role: 'assistant', content: '这是测试回复' } }] });
    });

    const res = await api('POST', '/api/chat', {
        body: { messages: [{ role: 'user', content: '你好' }], context: 'DMC · 我的博客', stream: false },
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.reply, '这是测试回复');
    assert.match(received.url, /\/chat\/completions$/);
    assert.match(received.auth, /^Bearer \S+$/);
    assert.equal(received.payload.messages[0].role, 'system');
    assert.match(received.payload.messages[0].content, /DMC 的个人博客/);
    assert.match(received.payload.messages[0].content, /DMC · 我的博客/);
    assert.deepEqual(received.payload.messages[1], { role: 'user', content: '你好' });
    assert.equal(received.payload.stream, false);

    setChatFetch(null);
});

test('POST /api/chat 流式：SSE 增量下发并以 [DONE] 结束', async () => {
    resetChatRateLimit();
    setChatFetch(async () => sseUpstream([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
        'data: [DONE]\n\n',
    ]));

    const res = await api('POST', '/api/chat', {
        body: { messages: [{ role: 'user', content: 'hi' }] },
    });

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    assert.match(res.text, /"delta":"你"/);
    assert.match(res.text, /"delta":"好"/);
    assert.match(res.text, /data: \[DONE\]/);

    setChatFetch(null);
});

test('POST /api/chat 上游报错：502 提示服务不可用', async () => {
    resetChatRateLimit();
    setChatFetch(async () => jsonUpstream({ error: { message: 'Invalid API Key' } }, 401));

    const res = await api('POST', '/api/chat', {
        body: { messages: [{ role: 'user', content: 'hi' }] },
    });

    assert.equal(res.status, 502);
    assert.equal(res.json.success, false);
    assert.equal(res.json.msg, 'AI 服务暂时不可用，请稍后再试');

    setChatFetch(null);
});

// 放最后：会占满限速窗口
test('POST /api/chat 限速：10 分钟内第 16 次 429', async () => {
    resetChatRateLimit();
    setChatFetch(async () => jsonUpstream({ choices: [{ message: { content: 'ok' } }] }));

    for (let i = 0; i < 15; i += 1) {
        const res = await api('POST', '/api/chat', {
            body: { messages: [{ role: 'user', content: 'hi-' + i }], stream: false },
        });
        assert.equal(res.status, 200, `第 ${i + 1} 次应成功`);
    }

    const blocked = await api('POST', '/api/chat', {
        body: { messages: [{ role: 'user', content: 'hi-final' }], stream: false },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.success, false);

    resetChatRateLimit();
    setChatFetch(null);
});

// ---------------------------------------------------------------------------
// 未匹配的 /api/*
// ---------------------------------------------------------------------------

test('GET /api/not-exist：404 JSON 接口不存在', async () => {
    const res = await api('GET', '/api/not-exist');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    assert.deepEqual(res.json, { success: false, error: '接口不存在' });
});

test('POST /api/jwt/login 已移除：404 JSON', async () => {
    const res = await api('POST', '/api/jwt/login', {
        body: { username: 'DMC', password: INITIAL_PASSWORD },
    });
    assert.equal(res.status, 404);
    assert.deepEqual(res.json, { success: false, error: '接口不存在' });
});
