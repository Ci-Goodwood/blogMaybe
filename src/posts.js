'use strict';

/**
 * 文章存储与业务校验。
 *
 * - 读：public/data/posts.json（路径由 config 统一提供，可用环境变量覆盖）
 * - 写：原子写（.tmp + rename）+ 进程内串行锁，防止并发写损坏文件
 * - content 入库前统一做白名单净化
 */

const config = require('./config');
const { readJsonArray, writeJsonAtomic, createMutex } = require('./store');
const { sanitizeHtml, cleanText, countChars } = require('./sanitize');

const TITLE_MIN = 2;
const TITLE_MAX = 100;
const CATEGORY_MAX = 50;
const SUMMARY_MIN = 10;
const SUMMARY_MAX = 300;
const CONTENT_MAX = 200000;

const postsMutex = createMutex();

// ---------------------------------------------------------------------------
// 时间工具
// ---------------------------------------------------------------------------

/** 本地日期 YYYY-MM-DD */
function todayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
}

function nowIso() {
    return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// 归一化 / 排序
// ---------------------------------------------------------------------------

/** 统一文章对外字段，并为老数据补 updatedAt（ISO） */
function normalizePost(raw) {
    const post = {
        id: Number(raw.id),
        title: typeof raw.title === 'string' ? raw.title : '',
        date: typeof raw.date === 'string' ? raw.date : '',
        category: typeof raw.category === 'string' ? raw.category : '',
        summary: typeof raw.summary === 'string' ? raw.summary : '',
        content: typeof raw.content === 'string' ? raw.content : '',
        updatedAt: null,
    };
    if (typeof raw.updatedAt === 'string' && raw.updatedAt) {
        post.updatedAt = raw.updatedAt;
    } else if (post.date && /^\d{4}-\d{2}-\d{2}$/.test(post.date)) {
        // 老数据没有 updatedAt，用发布日期 00:00:00Z 兜底，保证字段始终为 ISO
        post.updatedAt = post.date + 'T00:00:00.000Z';
    }
    return post;
}

/** 按日期倒序（同日按 id 倒序） */
function sortPosts(posts) {
    return posts.slice().sort((a, b) => {
        const da = Date.parse(a.date) || 0;
        const db = Date.parse(b.date) || 0;
        if (db !== da) return db - da;
        return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
}

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

/**
 * 校验并净化文章输入。
 * @returns {{ok:true,value:{title,category,summary,content}}|{ok:false,msg:string}}
 */
function validatePostInput(body) {
    if (!body || typeof body !== 'object') {
        return { ok: false, msg: '请求参数错误' };
    }

    const title = cleanText(body.title);
    const category = cleanText(body.category);
    const summary = cleanText(body.summary);
    const rawContent = typeof body.content === 'string' ? body.content : '';

    const titleLength = countChars(title);
    if (titleLength < TITLE_MIN || titleLength > TITLE_MAX) {
        return { ok: false, msg: `标题长度需为 ${TITLE_MIN}-${TITLE_MAX} 字` };
    }

    const categoryLength = countChars(category);
    if (categoryLength === 0) {
        return { ok: false, msg: '分类不能为空' };
    }
    if (categoryLength > CATEGORY_MAX) {
        return { ok: false, msg: `分类最长 ${CATEGORY_MAX} 字` };
    }

    const summaryLength = countChars(summary);
    if (summaryLength < SUMMARY_MIN || summaryLength > SUMMARY_MAX) {
        return { ok: false, msg: `摘要长度需为 ${SUMMARY_MIN}-${SUMMARY_MAX} 字` };
    }

    if (!rawContent.trim()) {
        return { ok: false, msg: '正文不能为空' };
    }
    if (countChars(rawContent) > CONTENT_MAX) {
        return { ok: false, msg: '正文过长' };
    }

    const content = sanitizeHtml(rawContent);
    const textOnly = content.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
    if (!textOnly && !/<img\b/i.test(content)) {
        return { ok: false, msg: '正文不能为空' };
    }

    return { ok: true, value: { title, category, summary, content } };
}

// ---------------------------------------------------------------------------
// 读取
// ---------------------------------------------------------------------------

function readRawPosts() {
    return readJsonArray(config.POSTS_FILE);
}

function listPosts() {
    return sortPosts(readRawPosts().map(normalizePost));
}

function getPostById(id) {
    const target = Number(id);
    if (!Number.isInteger(target)) return null;
    return listPosts().find((post) => post.id === target) || null;
}

// ---------------------------------------------------------------------------
// 写入（串行 + 原子）
// ---------------------------------------------------------------------------

/**
 * 新建文章。
 * @param {{title,category,summary,content}} input 已经 validatePostInput 校验净化
 */
function createPost(input) {
    return postsMutex(() => {
        const rawPosts = readRawPosts();
        const maxId = rawPosts.reduce((max, post) => Math.max(max, Number(post.id) || 0), 0);
        const post = {
            id: maxId + 1,
            title: input.title,
            date: todayStr(),
            category: input.category,
            summary: input.summary,
            content: input.content,
            updatedAt: nowIso(),
        };
        rawPosts.push(post);
        writeJsonAtomic(config.POSTS_FILE, rawPosts);
        return normalizePost(post);
    });
}

/**
 * 编辑文章。
 * @returns {{ok:true,post:object}|{ok:false,notFound:true}}
 */
function updatePost(id, input) {
    return postsMutex(() => {
        const target = Number(id);
        const rawPosts = readRawPosts();
        const index = rawPosts.findIndex((post) => Number(post.id) === target);
        if (index === -1) return { ok: false, notFound: true };
        const updated = {
            ...rawPosts[index],
            title: input.title,
            category: input.category,
            summary: input.summary,
            content: input.content,
            id: Number(rawPosts[index].id),
            date: rawPosts[index].date,
            updatedAt: nowIso(),
        };
        rawPosts[index] = updated;
        writeJsonAtomic(config.POSTS_FILE, rawPosts);
        return { ok: true, post: normalizePost(updated) };
    });
}

/**
 * 删除文章。
 * @returns {{ok:true,post:object}|{ok:false,notFound:true}}
 */
function deletePost(id) {
    return postsMutex(() => {
        const target = Number(id);
        const rawPosts = readRawPosts();
        const index = rawPosts.findIndex((post) => Number(post.id) === target);
        if (index === -1) return { ok: false, notFound: true };
        const removed = rawPosts.splice(index, 1)[0];
        writeJsonAtomic(config.POSTS_FILE, rawPosts);
        return { ok: true, post: normalizePost(removed) };
    });
}

module.exports = {
    // 校验
    validatePostInput,
    // 读
    listPosts,
    getPostById,
    // 写
    createPost,
    updatePost,
    deletePost,
    // 工具
    normalizePost,
    sortPosts,
    todayStr,
    nowIso,
    // 限制（测试/文档用）
    LIMITS: { TITLE_MIN, TITLE_MAX, CATEGORY_MAX, SUMMARY_MIN, SUMMARY_MAX, CONTENT_MAX },
};
