'use strict';

/**
 * 统一路径 / 运行配置。
 *
 * 所有路径都允许用环境变量覆盖，便于测试时使用临时数据目录，
 * 避免污染 public/data 与 src/user.json 等真实数据：
 *   BLOG_WEB_ROOT      静态站点根目录（默认 <项目>/public）
 *   BLOG_DATA_DIR      数据目录（默认 <webRoot>/data）
 *   BLOG_POSTS_FILE    文章数据文件（默认 <dataDir>/posts.json）
 *   BLOG_COMMENTS_FILE 留言数据文件（默认 <dataDir>/comments.json）
 *   BLOG_UPLOADS_DIR   上传目录（默认 <webRoot>/uploads）
 *   BLOG_SESSIONS_DIR  session 文件目录（默认 <项目>/sessions）
 *   BLOG_USER_FILE     管理员账号文件（默认 src/user.json）
 *   BLOG_LOG_DIR       日志目录（默认 <项目>/logs）
 */

const path = require('path');
const fs = require('fs');

function resolveFromEnv(envName, fallback) {
    const value = process.env[envName];
    if (typeof value === 'string' && value.trim()) {
        return path.resolve(value.trim());
    }
    return fallback;
}

const ROOT = path.resolve(__dirname, '..');

const WEB_ROOT = resolveFromEnv('BLOG_WEB_ROOT', path.join(ROOT, 'public'));
const DATA_DIR = resolveFromEnv('BLOG_DATA_DIR', path.join(WEB_ROOT, 'data'));
const POSTS_FILE = resolveFromEnv('BLOG_POSTS_FILE', path.join(DATA_DIR, 'posts.json'));
const COMMENTS_FILE = resolveFromEnv('BLOG_COMMENTS_FILE', path.join(DATA_DIR, 'comments.json'));
const UPLOADS_DIR = resolveFromEnv('BLOG_UPLOADS_DIR', path.join(WEB_ROOT, 'uploads'));
const SESSIONS_DIR = resolveFromEnv('BLOG_SESSIONS_DIR', path.join(ROOT, 'sessions'));
const USER_FILE = resolveFromEnv('BLOG_USER_FILE', path.join(__dirname, 'user.json'));
const LOG_DIR = resolveFromEnv('BLOG_LOG_DIR', path.join(ROOT, 'logs'));

// 上传文件的公开访问前缀（与 express.static /uploads 对应）
const UPLOADS_URL_PREFIX = '/uploads';

/** 确保数据、上传、会话目录存在（幂等） */
function ensureRuntimeDirs() {
    const dirs = [DATA_DIR, UPLOADS_DIR, SESSIONS_DIR];
    for (const dir of dirs) {
        try {
            fs.mkdirSync(dir, { recursive: true });
        } catch (err) {
            // 目录不可创建时不阻塞启动，具体读写时再报错
        }
    }
}

module.exports = {
    ROOT,
    WEB_ROOT,
    DATA_DIR,
    POSTS_FILE,
    COMMENTS_FILE,
    UPLOADS_DIR,
    SESSIONS_DIR,
    USER_FILE,
    LOG_DIR,
    UPLOADS_URL_PREFIX,
    ensureRuntimeDirs,
};
