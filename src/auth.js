'use strict';

/**
 * 单管理员认证模块。
 *
 * - 账号配置：src/user.json，结构 { "admin": { "username", "salt", "hash" } }
 * - 密码校验：scryptSync(password, salt, 64) 与 hash 用 timingSafeEqual 比对
 * - 登录失败限速：内存 Map，按 IP 统计，10 分钟内最多 5 次失败
 * - needLogin：写接口统一 401 { success:false, msg:"未登录" }
 */

const crypto = require('crypto');
const fs = require('fs');

const config = require('./config');
const { writeJsonAtomic } = require('./store');
const { systemLog } = require('./logger');

const HASH_BYTES = 64;
const SALT_BYTES = 16;

// 当 user.json 缺失时仍执行一次 scrypt，避免通过响应时间判断用户是否存在
const DUMMY_SALT = '00000000000000000000000000000000';

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

// ---------------------------------------------------------------------------
// user.json 读取 / 写入
// ---------------------------------------------------------------------------

/** 读取管理员配置；文件缺失或结构非法返回 null（失败关闭） */
function readAdmin() {
    try {
        const raw = fs.readFileSync(config.USER_FILE, 'utf8');
        const data = JSON.parse(raw);
        const admin = data && data.admin;
        if (!admin
            || typeof admin.username !== 'string'
            || typeof admin.salt !== 'string'
            || typeof admin.hash !== 'string') {
            return null;
        }
        return admin;
    } catch (err) {
        return null;
    }
}

/** 当前管理员用户名（无配置时返回 null） */
function getAdminUsername() {
    const admin = readAdmin();
    return admin ? admin.username : null;
}

function safeEqualString(a, b) {
    const bufA = Buffer.from(String(a), 'utf8');
    const bufB = Buffer.from(String(b), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function safeEqualHex(a, b) {
    try {
        const bufA = Buffer.from(String(a), 'hex');
        const bufB = Buffer.from(String(b), 'hex');
        if (bufA.length === 0 || bufA.length !== bufB.length) return false;
        return crypto.timingSafeEqual(bufA, bufB);
    } catch (err) {
        return false;
    }
}

/**
 * 校验用户名 + 密码。
 * 无论用户是否存在都会执行 scrypt，降低时序侧信道。
 * @returns {boolean}
 */
function verifyCredentials(username, password) {
    const admin = readAdmin();
    const user = typeof username === 'string' ? username : '';
    const pwd = typeof password === 'string' ? password : '';
    const salt = admin ? admin.salt : DUMMY_SALT;

    let computedHex = '';
    try {
        computedHex = crypto.scryptSync(pwd, salt, HASH_BYTES).toString('hex');
    } catch (err) {
        computedHex = '';
    }

    if (!admin) return false;

    const usernameOk = safeEqualString(user, admin.username);
    const passwordOk = safeEqualHex(computedHex, admin.hash);
    return usernameOk && passwordOk;
}

/**
 * 修改管理员密码：随机 salt + scrypt 后原子写回 user.json。
 * @param {string} newPassword 已通过业务层长度校验的新密码
 */
function updatePassword(newPassword) {
    const admin = readAdmin() || { username: 'DMC' };
    const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
    const hash = crypto.scryptSync(newPassword, salt, HASH_BYTES).toString('hex');
    writeJsonAtomic(config.USER_FILE, {
        admin: {
            username: admin.username,
            salt,
            hash,
        },
    });
}

// ---------------------------------------------------------------------------
// 登录失败限速（IP 维度）
// ---------------------------------------------------------------------------

/** ip -> 失败时间戳数组 */
const loginFailures = new Map();

function pruneFailures(ip, now) {
    const list = loginFailures.get(ip);
    if (!list) return [];
    const fresh = list.filter((ts) => now - ts < LOGIN_WINDOW_MS);
    if (fresh.length === 0) loginFailures.delete(ip);
    else loginFailures.set(ip, fresh);
    return fresh;
}

/** 是否已被限速（10 分钟内失败次数达到上限） */
function isLoginBlocked(ip) {
    const now = Date.now();
    const list = pruneFailures(ip, now);
    return list.length >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(ip) {
    const now = Date.now();
    const list = pruneFailures(ip, now);
    list.push(now);
    loginFailures.set(ip, list);
}

function clearLoginFailures(ip) {
    loginFailures.delete(ip);
}

/** 仅供测试：清空全部登录失败记录 */
function resetLoginRateLimit() {
    loginFailures.clear();
}

// 定期清理过期记录，避免 Map 无限增长（unref 不阻塞进程退出）
const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const ip of Array.from(loginFailures.keys())) {
        pruneFailures(ip, now);
    }
}, 60 * 1000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

// ---------------------------------------------------------------------------
// 中间件
// ---------------------------------------------------------------------------

/** 需要登录的接口中间件（未登录统一 401） */
function needLogin(req, res, next) {
    if (req.session && req.session.isLogin === true) {
        req.username = req.session.username || getAdminUsername() || null;
        return next();
    }
    return res.status(401).json({ success: false, msg: '未登录' });
}

module.exports = {
    getAdminUsername,
    verifyCredentials,
    updatePassword,
    needLogin,
    // 限速相关
    isLoginBlocked,
    recordLoginFailure,
    clearLoginFailures,
    resetLoginRateLimit,
    // 常量（测试/文档用）
    LOGIN_WINDOW_MS,
    LOGIN_MAX_FAILURES,
};
