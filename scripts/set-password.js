#!/usr/bin/env node
'use strict';

/**
 * 重置管理员密码。
 *
 * 用法：
 *   node scripts/set-password.js <新密码> [用户名]
 *
 * - 密码长度 8-64
 * - 随机 salt（16 字节 hex）+ scrypt(64 字节) 写入 src/user.json
 * - 用户名不传时保留原用户名（首次生成时为 DMC）
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const USER_FILE = process.env.BLOG_USER_FILE
    ? path.resolve(process.env.BLOG_USER_FILE)
    : path.join(ROOT, 'src', 'user.json');

const password = process.argv[2];
const usernameArg = process.argv[3];

if (!password) {
    console.error('用法: node scripts/set-password.js <新密码> [用户名]');
    process.exit(1);
}

const length = Array.from(password).length;
if (length < 8 || length > 64) {
    console.error('密码长度需要 8-64 位');
    process.exit(1);
}

let current = null;
try {
    current = JSON.parse(fs.readFileSync(USER_FILE, 'utf8'));
} catch (err) {
    // 文件不存在时从零生成
}

const username = usernameArg || (current && current.admin && current.admin.username) || 'DMC';
const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, salt, 64).toString('hex');

const payload = { admin: { username: username, salt: salt, hash: hash } };
fs.mkdirSync(path.dirname(USER_FILE), { recursive: true });
fs.writeFileSync(USER_FILE + '.tmp', JSON.stringify(payload, null, 4), 'utf8');
fs.renameSync(USER_FILE + '.tmp', USER_FILE);

console.log('已更新管理员账号:');
console.log('  用户名: ' + username);
console.log('  密码文件: ' + USER_FILE);
console.log('重启服务后生效（若服务在跑）。');
