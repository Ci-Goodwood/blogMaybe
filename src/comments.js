'use strict';

/**
 * 游客留言 / 评论模块。
 *
 * - 数据文件：public/data/comments.json（config.COMMENTS_FILE，可 env 覆盖）
 * - 公开数据永不返回 IP
 * - 蜜罐字段 website 非空视为机器人，直接丢弃
 * - 同 IP 10 分钟最多 3 条（内存 Map，带定期清理）
 * - 内容按纯文本存储（不渲染 HTML）
 */

const config = require('./config');
const { readJsonArray, writeJsonAtomic, createMutex } = require('./store');
const { cleanText, countChars } = require('./sanitize');
const { todayStr } = require('./posts');

const NAME_MAX = 20;
const CONTENT_MAX = 500;
const COMMENT_WINDOW_MS = 10 * 60 * 1000;
const COMMENT_MAX_PER_WINDOW = 3;
const PUBLIC_LIST_LIMIT = 200;

const commentsMutex = createMutex();

// ---------------------------------------------------------------------------
// 归一化
// ---------------------------------------------------------------------------

function normalizeComment(raw) {
    const postId = raw.postId === null || raw.postId === undefined || raw.postId === ''
        ? null
        : Number(raw.postId);
    return {
        id: Number(raw.id),
        postId: Number.isInteger(postId) ? postId : null,
        name: typeof raw.name === 'string' ? raw.name : '',
        content: typeof raw.content === 'string' ? raw.content : '',
        date: typeof raw.date === 'string' ? raw.date : '',
    };
}

function sortByTimeDesc(a, b) {
    const da = Date.parse(a.date) || 0;
    const db = Date.parse(b.date) || 0;
    if (db !== da) return db - da;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
}

function sortByTimeAsc(a, b) {
    return -sortByTimeDesc(a, b);
}

// ---------------------------------------------------------------------------
// 限速（IP 维度）
// ---------------------------------------------------------------------------

/** ip -> 留言时间戳数组 */
const commentTimes = new Map();

function pruneCommentTimes(ip, now) {
    const list = commentTimes.get(ip);
    if (!list) return [];
    const fresh = list.filter((ts) => now - ts < COMMENT_WINDOW_MS);
    if (fresh.length === 0) commentTimes.delete(ip);
    else commentTimes.set(ip, fresh);
    return fresh;
}

function isCommentBlocked(ip) {
    return pruneCommentTimes(ip, Date.now()).length >= COMMENT_MAX_PER_WINDOW;
}

function recordComment(ip) {
    const now = Date.now();
    const list = pruneCommentTimes(ip, now);
    list.push(now);
    commentTimes.set(ip, list);
}

/** 仅供测试：清空全部留言限速记录 */
function resetCommentRateLimit() {
    commentTimes.clear();
}

const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const ip of Array.from(commentTimes.keys())) {
        pruneCommentTimes(ip, now);
    }
}, 60 * 1000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

// ---------------------------------------------------------------------------
// 读取
// ---------------------------------------------------------------------------

/**
 * 留言列表。
 * - 带 postId：该文章下留言，按时间正序
 * - 不带 postId：全站留言，按时间倒序，最多 200 条
 */
function listComments(postId) {
    const all = readJsonArray(config.COMMENTS_FILE).map(normalizeComment);
    if (postId !== null && postId !== undefined) {
        const target = Number(postId);
        if (!Number.isInteger(target)) return [];
        return all.filter((comment) => comment.postId === target).sort(sortByTimeAsc);
    }
    return all.sort(sortByTimeDesc).slice(0, PUBLIC_LIST_LIMIT);
}

// ---------------------------------------------------------------------------
// 写入
// ---------------------------------------------------------------------------

/**
 * 新增留言（含蜜罐与限速检查）。
 * @returns {{ok:true,honeypot?:true,comment?:object}|{ok:false,status:number,msg:string}}
 */
function addComment(payload, ip) {
    const body = payload && typeof payload === 'object' ? payload : {};

    // 蜜罐：填了 website 的必是机器人，静默丢弃
    if (typeof body.website === 'string' && body.website.trim() !== '') {
        return { ok: true, honeypot: true };
    }
    if (typeof body.website !== 'undefined' && body.website !== null && typeof body.website !== 'string') {
        return { ok: true, honeypot: true };
    }

    if (isCommentBlocked(ip)) {
        return { ok: false, status: 429, msg: '留言太频繁，请稍后再试' };
    }

    let postId = null;
    if (body.postId !== null && body.postId !== undefined && body.postId !== '') {
        postId = Number(body.postId);
        if (!Number.isInteger(postId)) {
            return { ok: false, status: 400, msg: '文章 ID 无效' };
        }
    }

    let name = cleanText(body.name);
    if (name === '') name = '匿名';
    const nameLength = countChars(name);
    if (nameLength > NAME_MAX) {
        return { ok: false, status: 400, msg: `昵称最长 ${NAME_MAX} 字` };
    }

    const content = cleanText(body.content);
    const contentLength = countChars(content);
    if (contentLength < 1 || contentLength > CONTENT_MAX) {
        return { ok: false, status: 400, msg: `留言内容需为 1-${CONTENT_MAX} 字` };
    }

    return commentsMutex(() => {
        const all = readJsonArray(config.COMMENTS_FILE);
        const maxId = all.reduce((max, comment) => Math.max(max, Number(comment.id) || 0), 0);
        const comment = {
            id: maxId + 1,
            postId,
            name,
            content,
            date: todayStr(),
        };
        all.push(comment);
        writeJsonAtomic(config.COMMENTS_FILE, all);
        recordComment(ip);
        return { ok: true, comment: normalizeComment(comment) };
    });
}

/**
 * 删除留言（管理员）。
 * @returns {{ok:true,comment:object}|{ok:false,notFound:true}}
 */
function deleteComment(id) {
    return commentsMutex(() => {
        const target = Number(id);
        const all = readJsonArray(config.COMMENTS_FILE);
        const index = all.findIndex((comment) => Number(comment.id) === target);
        if (index === -1) return { ok: false, notFound: true };
        const removed = all.splice(index, 1)[0];
        writeJsonAtomic(config.COMMENTS_FILE, all);
        return { ok: true, comment: normalizeComment(removed) };
    });
}

module.exports = {
    listComments,
    addComment,
    deleteComment,
    // 限速
    isCommentBlocked,
    resetCommentRateLimit,
    LIMITS: { NAME_MAX, CONTENT_MAX, COMMENT_WINDOW_MS, COMMENT_MAX_PER_WINDOW, PUBLIC_LIST_LIMIT },
};
