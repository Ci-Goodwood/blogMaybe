#!/usr/bin/env node

const { startServer } = require('./src/server-core');
const { systemLog, setLogLevel } = require('./src/logger');

const args = process.argv.slice(2);
let port = 8080;
let logLevel = 'INFO';
let trustProxy = true;

args.forEach((arg, index) => {
    if (arg === '--port' || arg === '-p') {
        port = parseInt(args[index + 1]) || 8080;
    }
    if (arg === '--log-level' || arg === '-l') {
        logLevel = args[index + 1]?.toUpperCase() || 'INFO';
    }
    if (arg === '--trust-proxy') {
        trustProxy = true;
    }
    if (arg === '--no-trust-proxy') {
        trustProxy = false;
    }
    if (arg === '--help' || arg === '-h') {
        console.log(`
用法: node server.js [选项]

选项:
  -p, --port <端口>      设置服务器端口 (默认: 8080)
  -l, --log-level <级别> 设置日志级别 (DEBUG/INFO/WARNING/ERROR) (默认: INFO)
  --trust-proxy          开启内网穿透代理头解析（默认启用，frp/ngrok/cpolar必备）
  --no-trust-proxy       关闭代理头解析，仅直连局域网时使用
  -h, --help             显示帮助信息

示例:
  node server.js
  node server.js --port 3000
  node server.js --log-level DEBUG
  node server.js -p 3000 -l DEBUG
  # 内网穿透标准启动命令
  node server.js --trust-proxy -p 8080
        `);
        process.exit(0);
    }
});

setLogLevel(logLevel);

console.log(`
╔═══════════════════════════════════════════╗
║   📝 博客服务器                          ║
║   🏛️  包豪斯风格 · 复古纸色              ╚═══════════════════════════════════════════╝
`);

// 覆盖代理信任配置
const core = require('./src/server-core');
core.SERVER_CONFIG.trustProxy = trustProxy;
startServer(port);