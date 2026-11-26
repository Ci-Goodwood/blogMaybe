#!/usr/bin/env node
'use strict';

/**
 * 备份文章、留言与上传图片。
 *
 * 用法：
 *   node scripts/backup.js
 *
 * 产物：backups/backup-YYYYMMDD-HHmmss/{data/, uploads/}
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = process.env.BLOG_WEB_ROOT ? path.resolve(process.env.BLOG_WEB_ROOT) : path.join(ROOT, 'public');
const DATA_DIR = path.join(PUBLIC, 'data');
const UPLOADS_DIR = path.join(PUBLIC, 'uploads');
const BACKUP_ROOT = path.join(ROOT, 'backups');

function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

const target = path.join(BACKUP_ROOT, 'backup-' + stamp());
fs.mkdirSync(target, { recursive: true });

function copyDir(src, dest) {
    if (!fs.existsSync(src)) return 0;
    fs.mkdirSync(dest, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) count += copyDir(s, d);
        else if (entry.isFile()) { fs.copyFileSync(s, d); count += 1; }
    }
    return count;
}

const dataCount = copyDir(DATA_DIR, path.join(target, 'data'));
const uploadCount = copyDir(UPLOADS_DIR, path.join(target, 'uploads'));

console.log('备份完成: ' + target);
console.log('  数据文件: ' + dataCount + ' 个');
console.log('  上传图片: ' + uploadCount + ' 个');
