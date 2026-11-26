const fs = require('fs');
const path = require('path');

const config = require('./config');

const LOG_CONFIG = {
    // 日志目录统一由 config 提供（BLOG_LOG_DIR 可覆盖，测试时指向临时目录）
    logDir: config.LOG_DIR,
    logMaxSize: 10 * 1024 * 1024,
    logMaxDays: 30,
};

const LOG_LEVEL = {
    DEBUG: 0,
    INFO: 1,
    WARNING: 2,
    ERROR: 3,
};

const LEVEL_NAMES = ['DEBUG', 'INFO', 'WARNING', 'ERROR'];
let currentLogLevel = LOG_LEVEL.DEBUG;

function getDateStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
}

function getTimestamp() {
    return new Date().toISOString();
}

function ensureLogDirs() {
    const dirs = [
        path.join(LOG_CONFIG.logDir, 'access'),
        path.join(LOG_CONFIG.logDir, 'system'),
        path.join(LOG_CONFIG.logDir, 'error'),
    ];
    dirs.forEach(dir => {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    });
}

function checkLogRotation(logPath, logDir) {
    const today = getDateStr();
    const baseName = path.basename(logPath, '.log');

    if (!logPath.includes(today)) {
        if (fs.existsSync(logPath)) {
            const archivePath = path.join(logDir, baseName + '_' + today + '.log');
            if (fs.existsSync(archivePath)) {
                const content = fs.readFileSync(logPath, 'utf8');
                fs.appendFileSync(archivePath, content);
                fs.unlinkSync(logPath);
            } else {
                fs.renameSync(logPath, archivePath);
            }
        }
        return;
    }

    if (fs.existsSync(logPath)) {
        const stats = fs.statSync(logPath);
        if (stats.size > LOG_CONFIG.logMaxSize) {
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const archivePath = path.join(logDir, baseName + '_' + timestamp + '.log');
            fs.renameSync(logPath, archivePath);
        }
    }
}

function writeLog(logDir, filename, content) {
    try {
        ensureLogDirs();
        const filePath = path.join(logDir, filename);
        checkLogRotation(filePath, logDir);
        fs.appendFileSync(filePath, content + '\n');
    } catch (err) {
        console.error('日志写入失败:', err);
    }
}

function systemLog(level, message, meta) {
    const levelValue = LOG_LEVEL[level];
    if (levelValue < currentLogLevel) return;

    const timestamp = getTimestamp();
    const levelName = LEVEL_NAMES[levelValue];
    const metaStr = meta ? ' | ' + JSON.stringify(meta) : '';
    const logEntry = '[' + timestamp + '] [' + levelName + '] ' + message + metaStr;

    writeLog(
        path.join(LOG_CONFIG.logDir, 'system'),
        'system.log',
        logEntry
    );

    if (level === 'ERROR') {
        writeLog(
            path.join(LOG_CONFIG.logDir, 'error'),
            'error.log',
            logEntry
        );
    }

    console.log(logEntry);
}

// 兼容Express req对象，保留原有日志格式不变
function accessLog(req, statusCode, size, responseTime) {
    size = size || '-';
    responseTime = responseTime || '-';
    const timestamp = getDateStr();
    const time = new Date().toISOString();
    const clientIP = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || 'unknown';
    const method = req.method;
    const urlPath = req.originalUrl;
    const userAgent = req.headers['user-agent'] || '-';
    const referer = req.headers['referer'] || '-';

    const logEntry = '[' + time + '] ' + clientIP + ' - "' + method + ' ' + urlPath + '" ' + statusCode + ' ' + size + ' ' + responseTime + 'ms "' + referer + '" "' + userAgent + '"';

    const accessLogDir = path.join(LOG_CONFIG.logDir, 'access');
    const logFilename = 'access_' + timestamp + '.log';

    try {
        ensureLogDirs();
        const filePath = path.join(accessLogDir, logFilename);
        fs.appendFileSync(filePath, logEntry + '\n');
    } catch (err) {
        console.error('访问日志写入失败:', err);
    }

    writeLog(
        path.join(LOG_CONFIG.logDir, 'access'),
        'access.log',
        logEntry
    );
}

function cleanOldLogs() {
    const maxDays = LOG_CONFIG.logMaxDays;
    const now = Date.now();
    const maxAge = maxDays * 24 * 60 * 60 * 1000;

    const logDirs = ['access', 'system', 'error'];

    logDirs.forEach(dir => {
        const dirPath = path.join(LOG_CONFIG.logDir, dir);
        if (!fs.existsSync(dirPath)) return;

        const files = fs.readdirSync(dirPath);
        files.forEach(file => {
            if (file === 'access.log' || file === 'system.log' || file === 'error.log') {
                return;
            }
            const filePath = path.join(dirPath, file);
            const stats = fs.statSync(filePath);
            if (now - stats.mtimeMs > maxAge) {
                fs.unlinkSync(filePath);
                systemLog('DEBUG', '已删除过期日志: ' + file);
            }
        });
    });
}

function setLogLevel(level) {
    if (LOG_LEVEL[level] !== undefined) {
        currentLogLevel = LOG_LEVEL[level];
        systemLog('INFO', '日志级别已设置为: ' + level);
    }
}

module.exports = {
    LOG_LEVEL,
    LOG_CONFIG,
    systemLog,
    accessLog,
    cleanOldLogs,
    setLogLevel,
    ensureLogDirs,
    getDateStr,
};