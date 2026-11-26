'use strict';

/**
 * HTML 白名单净化（无第三方依赖）。
 *
 * 白名单标签：
 *   h1 h2 h3 h4 p br strong b em i u s del blockquote pre code ul ol li a img
 *   figure figcaption hr table thead tbody tr th td div span
 * 白名单属性：
 *   href src alt title class target rel width height loading
 *
 * 规则（docs/api-contract.md）：
 *   - script/style/iframe/object/embed/form/input 及所有 on* 属性一律删除；
 *   - href/src 的 javascript:、data:（img 的 src 除外）协议删除；
 *   - 代码块保持 <pre><code class="language-xxx"> 结构。
 *
 * 实现方式：手写字符扫描器（不依赖正则嵌套解析），
 * 危险原始文本标签（script/style/...）连同内容整体丢弃；
 * 不在白名单的普通标签只丢弃标签本身，保留内部文本。
 */

const ALLOWED_TAGS = new Set([
    'h1', 'h2', 'h3', 'h4', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del',
    'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'a', 'img', 'figure',
    'figcaption', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'span',
]);

const VOID_TAGS = new Set(['br', 'img', 'hr']);

const ALLOWED_ATTRS = new Set([
    'href', 'src', 'alt', 'title', 'class', 'target', 'rel', 'width', 'height', 'loading',
]);

// 这些标签的内容整体丢弃（原始文本 / 可执行 / 可嵌入内容）
const RAW_TEXT_TAGS = new Set([
    'script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript',
    'svg', 'math', 'title', 'textarea', 'select', 'xmp', 'plaintext',
]);

// 只需要丢弃标签、保留内部文本的标签（form/input 等）
// 它们不在 ALLOWED_TAGS 中，会走“仅丢弃标签”分支。

const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00a0',
    colon: ':',
    tab: '\t',
    newline: '\n',
    sol: '/',
    bsol: '\\',
};

function decodeEntities(input) {
    return String(input).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body) => {
        if (body[0] === '#') {
            const hex = body[1] === 'x' || body[1] === 'X';
            const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
            if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
                try {
                    return String.fromCodePoint(code);
                } catch (_) {
                    return match;
                }
            }
            return match;
        }
        const key = body.toLowerCase();
        return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
    });
}

function escapeHtml(input) {
    return String(input == null ? '' : input)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeAttr(input) {
    return String(input)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/** 判断 URL 是否危险：javascript:/vbscript:，以及（img 之外）data: */
function isUnsafeUrl(url, allowDataUrl) {
    let probe = decodeEntities(String(url)).toLowerCase();
    // 去掉控制字符与空白，防止 "java\tscript:" 之类绕过
    probe = probe.replace(/[\u0000-\u0020\u007f-\u009f]/g, '');
    if (probe.startsWith('javascript:') || probe.startsWith('vbscript:')) return true;
    if (!allowDataUrl && probe.startsWith('data:')) return true;
    // 纯属性引用不构成 URL
    if (probe.startsWith('#')) return false;
    return false;
}

/** 从 start（指向 '<'）解析一个标签；解析失败返回 null */
function scanTag(html, start) {
    let i = start + 1;
    let isClose = false;
    if (html[i] === '/') {
        isClose = true;
        i += 1;
    }
    if (!/[a-zA-Z]/.test(html[i] || '')) return null;
    const nameStart = i;
    while (i < html.length && /[a-zA-Z0-9:_-]/.test(html[i])) i += 1;
    const name = html.slice(nameStart, i).toLowerCase();

    let end = -1;
    let quote = null;
    for (let j = i; j < html.length; j += 1) {
        const ch = html[j];
        if (quote) {
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === '>') {
            end = j;
            break;
        }
    }
    if (end === -1) return null;

    let attrsText = html.slice(i, end);
    let selfClose = false;
    const trimmed = attrsText.replace(/\s+$/, '');
    if (trimmed.endsWith('/')) {
        selfClose = true;
        attrsText = trimmed.slice(0, -1);
    }
    return { name, isClose, selfClose, attrsText, end: end + 1 };
}

/** 解析标签内的属性串，返回 [{name, value}] */
function parseAttrs(text) {
    const attrs = [];
    let i = 0;
    const n = text.length;
    while (i < n) {
        while (i < n && /\s/.test(text[i])) i += 1;
        if (i >= n) break;
        const nameStart = i;
        while (i < n && !/[\s=/>]/.test(text[i])) i += 1;
        const name = text.slice(nameStart, i).toLowerCase();
        while (i < n && /\s/.test(text[i])) i += 1;
        let value = '';
        if (text[i] === '=') {
            i += 1;
            while (i < n && /\s/.test(text[i])) i += 1;
            const quote = text[i];
            if (quote === '"' || quote === "'") {
                i += 1;
                const valueStart = i;
                while (i < n && text[i] !== quote) i += 1;
                value = text.slice(valueStart, i);
                if (text[i] === quote) i += 1;
            } else {
                const valueStart = i;
                while (i < n && !/[\s>]/.test(text[i])) i += 1;
                value = text.slice(valueStart, i);
            }
        }
        if (name) attrs.push({ name, value });
    }
    return attrs;
}

/** 净化单个属性；返回 null 表示删除该属性 */
function sanitizeAttribute(tagName, attrName, rawValue) {
    if (!ALLOWED_ATTRS.has(attrName)) return null; // on* / style / 等一律删除

    let value = decodeEntities(rawValue == null ? '' : rawValue);
    // 去掉不可见控制字符
    value = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

    if (attrName === 'href' || attrName === 'src') {
        value = value.trim();
        if (!value) return null;
        const allowData = tagName === 'img' && attrName === 'src';
        if (isUnsafeUrl(value, allowData)) return null;
        return value;
    }

    if (attrName === 'class') {
        // 只保留安全的 class 字符，例如 language-js
        value = value.replace(/[^A-Za-z0-9_\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
        return value || null;
    }

    if (attrName === 'target') {
        value = value.trim().toLowerCase();
        return ['_blank', '_self', '_top', '_parent'].includes(value) ? value : null;
    }

    if (attrName === 'rel') {
        value = value.replace(/[^A-Za-z0-9_\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
        return value || null;
    }

    if (attrName === 'width' || attrName === 'height') {
        value = value.trim();
        return /^\d{1,5}(%|px)?$/.test(value) ? value : null;
    }

    if (attrName === 'loading') {
        value = value.trim().toLowerCase();
        return value === 'lazy' || value === 'eager' ? value : null;
    }

    // alt / title 等文本属性
    return value;
}

/**
 * 按白名单净化 HTML。
 * @param {string} input 原始 HTML
 * @returns {string} 净化后的 HTML
 */
function sanitizeHtml(input) {
    if (input == null) return '';
    const html = String(input);
    const n = html.length;
    let out = '';
    let i = 0;

    while (i < n) {
        const lt = html.indexOf('<', i);
        if (lt === -1) {
            out += html.slice(i);
            break;
        }
        out += html.slice(i, lt);

        // 注释整体删除
        if (html.startsWith('<!--', lt)) {
            const end = html.indexOf('-->', lt + 4);
            i = end === -1 ? n : end + 3;
            continue;
        }
        // doctype / 处理指令删除
        if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
            const end = html.indexOf('>', lt + 2);
            i = end === -1 ? n : end + 1;
            continue;
        }

        const tag = scanTag(html, lt);
        if (!tag) {
            // 不是合法标签，按文本转义
            out += '&lt;';
            i = lt + 1;
            continue;
        }
        i = tag.end;

        if (tag.isClose) {
            if (ALLOWED_TAGS.has(tag.name) && !VOID_TAGS.has(tag.name)) {
                out += '</' + tag.name + '>';
            }
            continue;
        }

        if (!ALLOWED_TAGS.has(tag.name)) {
            // 危险原始文本标签：连内容一起丢弃
            if (RAW_TEXT_TAGS.has(tag.name)) {
                const closeRe = new RegExp('</' + tag.name + '\\s*>', 'i');
                const rest = html.slice(i);
                const match = closeRe.exec(rest);
                i = match ? i + match.index + match[0].length : n;
            }
            // 其它标签（form/input/...）仅丢弃标签，保留内部文本
            continue;
        }

        const safeAttrs = [];
        for (const attr of parseAttrs(tag.attrsText)) {
            const value = sanitizeAttribute(tag.name, attr.name, attr.value);
            if (value !== null) safeAttrs.push([attr.name, value]);
        }

        // target="_blank" 时补齐 rel，防止 window.opener 攻击
        if (tag.name === 'a') {
            const target = safeAttrs.find((pair) => pair[0] === 'target');
            if (target && target[1].toLowerCase() === '_blank') {
                const rel = safeAttrs.find((pair) => pair[0] === 'rel');
                if (!rel) safeAttrs.push(['rel', 'noopener noreferrer']);
                else if (!/noopener/i.test(rel[1])) rel[1] = (rel[1] + ' noopener noreferrer').trim();
            }
        }

        const attrText = safeAttrs.length
            ? ' ' + safeAttrs.map(([key, value]) => key + '="' + escapeAttr(value) + '"').join(' ')
            : '';
        out += '<' + tag.name + attrText + '>';
    }

    return out;
}

/**
 * 纯文本清洗：统一换行、去掉控制字符、去首尾空白，可选截断。
 * 留言 content 按纯文本存储，不渲染 HTML。
 */
function cleanText(input, maxLength) {
    let text = input == null ? '' : String(input);
    text = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    text = text.trim();
    if (typeof maxLength === 'number' && maxLength > 0) {
        text = Array.from(text).slice(0, maxLength).join('');
    }
    return text;
}

/** 按 Unicode 码点统计字符数（中文/emoji 各算 1 个） */
function countChars(input) {
    return Array.from(String(input == null ? '' : input)).length;
}

module.exports = {
    ALLOWED_TAGS,
    ALLOWED_ATTRS,
    sanitizeHtml,
    escapeHtml,
    cleanText,
    countChars,
};
