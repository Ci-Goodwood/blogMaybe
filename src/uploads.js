'use strict';

/**
 * 图片上传（base64 dataUrl -> public/uploads/）。
 *
 * - 只接受 png / jpeg / webp / gif（MIME + 文件头双重校验）
 * - 解码后 ≤ 5MB
 * - 文件名由服务端生成：<时间戳>-<随机hex>.<ext>，扩展名从 MIME 推导
 * - 不落盘原始文件名，禁止路径穿越
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const config = require('./config');

const MAX_BYTES = 5 * 1024 * 1024;

const MIME_EXT = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
};

const DATA_URL_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/;

function hasPngMagic(buf) {
    return buf.length > 8
        && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
        && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
}

function hasJpegMagic(buf) {
    return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function hasGifMagic(buf) {
    if (buf.length < 6) return false;
    const header = buf.toString('ascii', 0, 6);
    return header === 'GIF87a' || header === 'GIF89a';
}

function hasWebpMagic(buf) {
    return buf.length > 12
        && buf.toString('ascii', 0, 4) === 'RIFF'
        && buf.toString('ascii', 8, 12) === 'WEBP';
}

const MAGIC_CHECKS = {
    png: hasPngMagic,
    jpg: hasJpegMagic,
    gif: hasGifMagic,
    webp: hasWebpMagic,
};

/**
 * 解析并保存上传图片。
 * @param {{filename?:string, dataUrl?:string}} body
 * @returns {{ok:true,url:string,filename:string,size:number}|{ok:false,status:number,msg:string}}
 */
function handleUpload(body) {
    if (!body || typeof body !== 'object') {
        return { ok: false, status: 400, msg: '请求参数错误' };
    }
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    if (!dataUrl) {
        return { ok: false, status: 400, msg: '缺少图片数据' };
    }

    const match = DATA_URL_RE.exec(dataUrl);
    if (!match) {
        return { ok: false, status: 400, msg: '不支持的图片格式' };
    }

    const mime = match[1].toLowerCase();
    const ext = MIME_EXT[mime];
    if (!ext) {
        return { ok: false, status: 400, msg: '只支持 PNG / JPEG / WebP / GIF 图片' };
    }

    const base64 = match[2].replace(/\s+/g, '');
    // 先按 base64 长度粗略拦截超大文件，避免无谓解码
    if (base64.length > Math.ceil(MAX_BYTES * 4 / 3) + 16) {
        return { ok: false, status: 400, msg: '图片大小不能超过 5MB' };
    }

    let buffer;
    try {
        buffer = Buffer.from(base64, 'base64');
    } catch (err) {
        return { ok: false, status: 400, msg: '图片数据无效' };
    }
    if (buffer.length === 0) {
        return { ok: false, status: 400, msg: '图片数据无效' };
    }
    if (buffer.length > MAX_BYTES) {
        return { ok: false, status: 400, msg: '图片大小不能超过 5MB' };
    }

    const magicCheck = MAGIC_CHECKS[ext];
    if (!magicCheck || !magicCheck(buffer)) {
        return { ok: false, status: 400, msg: '图片数据无效' };
    }

    // 文件名完全由服务端生成，不使用客户端 filename，杜绝路径穿越
    const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const targetPath = path.resolve(config.UPLOADS_DIR, filename);
    const baseDir = path.resolve(config.UPLOADS_DIR);
    if (path.dirname(targetPath) !== baseDir) {
        return { ok: false, status: 400, msg: '文件名不合法' };
    }

    try {
        fs.mkdirSync(baseDir, { recursive: true });
        fs.writeFileSync(targetPath, buffer, { mode: 0o644 });
    } catch (err) {
        return { ok: false, status: 500, msg: '图片保存失败' };
    }

    return {
        ok: true,
        url: `${config.UPLOADS_URL_PREFIX}/${filename}`,
        filename,
        size: buffer.length,
    };
}

module.exports = {
    handleUpload,
    MAX_BYTES,
};
