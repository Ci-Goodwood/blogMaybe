'use strict';

/**
 * 轻量 JSON 文件存储工具：
 * - readJsonArray：容错读取 JSON 数组（文件缺失 / 损坏时返回空数组）
 * - writeJsonAtomic：先写同目录 .tmp 再 rename，避免并发读到半截文件
 * - createMutex：同进程内的串行锁，防止并发写互相覆盖
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function readJsonArray(filePath) {
    try {
        if (!fs.existsSync(filePath)) return [];
        const raw = fs.readFileSync(filePath, 'utf8').trim();
        if (!raw) return [];
        const data = JSON.parse(raw);
        return Array.isArray(data) ? data : [];
    } catch (err) {
        return [];
    }
}

function writeJsonAtomic(filePath, data) {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = filePath + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    try {
        fs.writeFileSync(tmpPath, JSON.stringify(data, null, 4) + '\n', 'utf8');
        fs.renameSync(tmpPath, filePath);
    } catch (err) {
        try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch (_) { /* ignore */ }
        throw err;
    }
}

/**
 * 创建一把串行锁。所有任务按调用顺序执行，前一个失败不会阻塞后续任务。
 * @returns {(task: () => any) => Promise<any>}
 */
function createMutex() {
    let tail = Promise.resolve();
    return function withLock(task) {
        const run = tail.then(() => task());
        tail = run.then(
            () => undefined,
            () => undefined
        );
        return run;
    };
}

module.exports = {
    readJsonArray,
    writeJsonAtomic,
    createMutex,
};
