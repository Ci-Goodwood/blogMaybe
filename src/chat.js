'use strict';

/**
 * AI 对话代理（POST /api/chat）。
 *
 * 浏览器不直连 AI 服务：一是 API Key 不能暴露在前端，二是避免跨域。
 * 后端转发到 OpenAI 兼容接口（llama.cpp server），默认流式返回 SSE。
 *
 * 环境变量：
 *   AI_API_BASE   接口基址（默认 https://ai.goodwood-ci.asia/v1）
 *   AI_API_KEY    接口密钥（默认内置）
 *   AI_MODEL      模型名（默认 qwen）
 *   AI_TIMEOUT_MS 上游超时毫秒（默认 45000）
 *
 * 上限：单 IP 10 分钟 15 次；同时最多 2 路请求（手机端模型算力有限）。
 */

const { systemLog } = require('./logger');

const CHAT_CONFIG = {
    baseUrl: (process.env.AI_API_BASE || 'https://ai.goodwood-ci.asia/v1').replace(/\/+$/, ''),
    apiKey: process.env.AI_API_KEY || 'qwen-db91841d737c1b85',
    model: process.env.AI_MODEL || 'qwen',
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 45000,
};

const CHAT_WINDOW_MS = 10 * 60 * 1000;
const CHAT_MAX_PER_WINDOW = 15;
const MAX_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 1000;
const MAX_TOTAL_CHARS = 6000;
const MAX_CONTEXT_CHARS = 120;
const MAX_REPLY_TOKENS = 400;
const MAX_CONCURRENT = 2;

const SYSTEM_PROMPT = [
    '你是「DMC 的个人博客」网站右下角的 AI 助手，名字叫小D。',
    '这个博客是复古包豪斯风格的个人站点，有首页文章、留言板、关于、登录等页面。',
    '回答要求：使用简体中文；语气自然、口语化；控制在 150 字以内；',
    '输出纯文本，不要使用 Markdown 标题、代码块或表情符号；不确定的内容直接说不确定。',
].join('\n');

/** ip -> 请求时间戳数组 */
const chatTimes = new Map();
let activeRequests = 0;
let fetchImpl = (...args) => fetch(...args);

function setChatFetch(fn) {
    fetchImpl = typeof fn === 'function' ? fn : ((...args) => fetch(...args));
}

function resetChatRateLimit() {
    chatTimes.clear();
    activeRequests = 0;
}

function pruneChatTimes(ip, now) {
    const list = chatTimes.get(ip);
    if (!list) return [];
    const fresh = list.filter((ts) => now - ts < CHAT_WINDOW_MS);
    if (fresh.length === 0) chatTimes.delete(ip);
    else chatTimes.set(ip, fresh);
    return fresh;
}

/** 校验并裁剪前端传来的消息数组 */
function normalizeMessages(raw) {
    if (!Array.isArray(raw) || raw.length === 0) {
        return { ok: false, msg: '消息不能为空' };
    }
    if (raw.length > MAX_MESSAGES) {
        return { ok: false, msg: '对话过长，请清空后重新开始' };
    }

    const messages = [];
    let totalChars = 0;

    for (const item of raw) {
        if (!item || typeof item !== 'object') {
            return { ok: false, msg: '消息格式错误' };
        }
        const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
        if (!role) return { ok: false, msg: '消息角色无效' };
        if (typeof item.content !== 'string') return { ok: false, msg: '消息内容无效' };

        const content = item.content.trim();
        if (!content) return { ok: false, msg: '消息内容不能为空' };
        if (Array.from(content).length > MAX_MESSAGE_CHARS) {
            return { ok: false, msg: '单条消息不能超过 ' + MAX_MESSAGE_CHARS + ' 字' };
        }

        totalChars += content.length;
        messages.push({ role, content });
    }

    if (totalChars > MAX_TOTAL_CHARS) {
        return { ok: false, msg: '对话内容过长，请清空后重新开始' };
    }
    if (messages[messages.length - 1].role !== 'user') {
        return { ok: false, msg: '最后一条消息必须来自访客' };
    }
    return { ok: true, messages };
}

/** 把当前页面信息拼进系统提示，让回答更贴合上下文 */
function buildSystemPrompt(context) {
    const extra = typeof context === 'string' ? context.trim().slice(0, MAX_CONTEXT_CHARS) : '';
    return extra ? SYSTEM_PROMPT + '\n访客当前所在页面：' + extra : SYSTEM_PROMPT;
}

function upstreamHeaders() {
    return {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + CHAT_CONFIG.apiKey,
    };
}

function buildPayload(messages, context, stream) {
    return {
        model: CHAT_CONFIG.model,
        messages: [{ role: 'system', content: buildSystemPrompt(context) }].concat(messages),
        temperature: 0.6,
        top_p: 0.9,
        max_tokens: MAX_REPLY_TOKENS,
        stream,
    };
}

function errorText(payload) {
    if (!payload) return '';
    if (typeof payload === 'string') return payload;
    if (typeof payload.message === 'string') return payload.message;
    if (payload.error && typeof payload.error.message === 'string') return payload.error.message;
    return '';
}

/** 拿到上游响应体中的错误信息（仅用于日志） */
async function readErrorBody(upstreamRes) {
    try {
        return errorText(await upstreamRes.json());
    } catch (err) {
        return '';
    }
}

/** 非流式：一次性返回完整回复，供 curl 调试与降级使用 */
async function respondOnce(req, res, messages, context, ip) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_CONFIG.timeoutMs);
    try {
        const upstreamRes = await fetchImpl(CHAT_CONFIG.baseUrl + '/chat/completions', {
            method: 'POST',
            headers: upstreamHeaders(),
            body: JSON.stringify(buildPayload(messages, context, false)),
            signal: controller.signal,
        });

        if (!upstreamRes.ok) {
            const detail = await readErrorBody(upstreamRes);
            systemLog('WARNING', 'AI 对话上游返回错误', {
                ip,
                status: upstreamRes.status,
                detail: detail.slice(0, 200),
            });
            return res.status(502).json({ success: false, msg: 'AI 服务暂时不可用，请稍后再试' });
        }

        const data = await upstreamRes.json();
        const reply = data && data.choices && data.choices[0] &&
            data.choices[0].message && data.choices[0].message.content;
        if (typeof reply !== 'string' || !reply.trim()) {
            systemLog('WARNING', 'AI 对话返回空内容', { ip });
            return res.status(502).json({ success: false, msg: 'AI 没有给出回答，请换个说法再试' });
        }

        systemLog('INFO', 'AI 对话完成', { ip, chars: reply.trim().length });
        return res.json({ success: true, data: { reply: reply.trim() } });
    } catch (err) {
        const aborted = err && err.name === 'AbortError';
        systemLog('WARNING', aborted ? 'AI 对话上游超时' : 'AI 对话请求失败', {
            ip,
            error: err && err.message ? err.message : String(err),
        });
        return res.status(504).json({
            success: false,
            msg: aborted ? 'AI 思考超时了，请稍后再试' : 'AI 服务连接失败，请稍后再试',
        });
    } finally {
        clearTimeout(timer);
    }
}

/** 流式：逐段把增量文本以 SSE 推给浏览器 */
async function respondStream(req, res, messages, context, ip) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_CONFIG.timeoutMs);
    const started = Date.now();
    let clientGone = false;
    let reply = '';

    res.on('close', () => {
        if (!res.writableEnded) {
            clientGone = true;
            controller.abort();
        }
    });

    let upstreamRes;
    try {
        upstreamRes = await fetchImpl(CHAT_CONFIG.baseUrl + '/chat/completions', {
            method: 'POST',
            headers: Object.assign({ Accept: 'text/event-stream' }, upstreamHeaders()),
            body: JSON.stringify(buildPayload(messages, context, true)),
            signal: controller.signal,
        });
    } catch (err) {
        clearTimeout(timer);
        if (clientGone) return undefined;
        const aborted = err && err.name === 'AbortError';
        systemLog('WARNING', aborted ? 'AI 对话上游超时' : 'AI 对话请求失败', {
            ip,
            error: err && err.message ? err.message : String(err),
        });
        return res.status(504).json({
            success: false,
            msg: aborted ? 'AI 思考超时了，请稍后再试' : 'AI 服务连接失败，请稍后再试',
        });
    }

    if (!upstreamRes.ok) {
        clearTimeout(timer);
        const detail = await readErrorBody(upstreamRes);
        systemLog('WARNING', 'AI 对话上游返回错误', {
            ip,
            status: upstreamRes.status,
            detail: detail.slice(0, 200),
        });
        return res.status(502).json({ success: false, msg: 'AI 服务暂时不可用，请稍后再试' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // 关掉 nginx / 隧道侧缓冲，保证逐字输出
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    res.write(': connected\n\n');

    const contentType = String(upstreamRes.headers.get('content-type') || '');
    const send = (obj) => {
        if (!clientGone && !res.writableEnded) res.write('data: ' + JSON.stringify(obj) + '\n\n');
    };

    try {
        if (contentType.includes('text/event-stream')) {
            const decoder = new TextDecoder('utf-8');
            let buffer = '';
            let done = false;

            for await (const chunk of upstreamRes.body) {
                buffer += decoder.decode(chunk, { stream: true });
                let idx;
                while ((idx = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, idx).replace(/\r$/, '');
                    buffer = buffer.slice(idx + 1);
                    if (!line.startsWith('data:')) continue;
                    const raw = line.slice(5).trim();
                    if (!raw) continue;
                    if (raw === '[DONE]') {
                        done = true;
                        break;
                    }
                    let parsed;
                    try {
                        parsed = JSON.parse(raw);
                    } catch (parseErr) {
                        continue;
                    }
                    const delta = parsed && parsed.choices && parsed.choices[0] &&
                        parsed.choices[0].delta && parsed.choices[0].delta.content;
                    if (typeof delta === 'string' && delta) {
                        reply += delta;
                        send({ delta });
                    }
                }
                if (done) break;
            }
        } else {
            // 上游忽略 stream 参数时兜底：整段文本一次推完
            const data = await upstreamRes.json();
            const text = data && data.choices && data.choices[0] &&
                data.choices[0].message && data.choices[0].message.content;
            if (typeof text === 'string' && text.trim()) {
                reply = text.trim();
                send({ delta: reply });
            }
        }

        if (!reply.trim()) {
            send({ error: 'AI 没有给出回答，请换个说法再试' });
            systemLog('WARNING', 'AI 对话返回空内容', { ip });
        } else {
            systemLog('INFO', 'AI 对话完成', {
                ip,
                chars: reply.trim().length,
                cost: Date.now() - started,
                stream: true,
            });
        }
    } catch (err) {
        const aborted = err && err.name === 'AbortError';
        if (!clientGone) {
            send({ error: aborted ? 'AI 思考超时了，请稍后再试' : 'AI 回答中断，请重试' });
        }
        systemLog('WARNING', aborted ? 'AI 流式回答超时' : 'AI 流式回答异常', {
            ip,
            error: err && err.message ? err.message : String(err),
        });
    } finally {
        clearTimeout(timer);
        if (!clientGone && !res.writableEnded) {
            res.write('data: [DONE]\n\n');
            res.end();
        } else if (!res.writableEnded) {
            res.end();
        }
    }
    return undefined;
}

/**
 * POST /api/chat 处理器。
 * body: { messages: [{role, content}], context?: string, stream?: boolean }
 */
async function handleChatRequest(req, res, ip) {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const validation = normalizeMessages(body.messages);
    if (!validation.ok) {
        return res.status(400).json({ success: false, msg: validation.msg });
    }

    const now = Date.now();
    const hits = pruneChatTimes(ip, now);
    if (hits.length >= CHAT_MAX_PER_WINDOW) {
        systemLog('WARNING', 'AI 对话被限速', { ip });
        return res.status(429).json({ success: false, msg: '对话太频繁了，歇一会儿再聊吧' });
    }
    if (activeRequests >= MAX_CONCURRENT) {
        return res.status(429).json({ success: false, msg: 'AI 正在回答别人，请稍后再试' });
    }

    hits.push(now);
    chatTimes.set(ip, hits);
    activeRequests += 1;

    try {
        if (body.stream === false) {
            return await respondOnce(req, res, validation.messages, body.context, ip);
        }
        return await respondStream(req, res, validation.messages, body.context, ip);
    } finally {
        activeRequests -= 1;
    }
}

module.exports = {
    CHAT_CONFIG,
    SYSTEM_PROMPT,
    handleChatRequest,
    normalizeMessages,
    resetChatRateLimit,
    setChatFetch,
};
