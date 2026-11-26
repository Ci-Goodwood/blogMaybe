/* ==========================================================================
   DMC 博客 · AI 对话挂件
   触发按钮固定在导航栏里（不随滚动浮动），对话面板从按钮下方展开：
   桌面为右上角下拉浮窗，手机（<=768px）为底部抽屉
   后端：POST /api/chat（流式 SSE），不直接暴露 AI 接口密钥
   ========================================================================== */
(function () {
    'use strict';

    var doc = document;
    if (doc.querySelector('.chat-widget')) return;

    var DMC = (window.DMC = window.DMC || {});
    var STORAGE_KEY = 'dmc-chat-history';
    var MAX_HISTORY = 12;
    var MAX_INPUT = 1000;
    var GREETING = '你好，我是小D，这个站点的 AI 助手。可以聊聊站里的文章，也可以随便问点别的。';
    var SUGGESTIONS = ['这个博客都写了什么？', '帮我推荐一篇文章', '用一句话介绍这个网站'];

    /* 触发按钮跟着页头导航走（静态，不随滚动浮动）；
       没有导航栏的页面（登录页）不挂载挂件，避免出现无归属的按钮 */
    var navEl = doc.querySelector('.site-nav');
    var trigger = doc.querySelector('[data-chat-open]');
    if (!trigger) {
        if (!navEl) return;
        trigger = doc.createElement('button');
        trigger.type = 'button';
        trigger.className = 'nav-ai';
        trigger.setAttribute('data-chat-open', '');
        trigger.textContent = 'AI 对话';
        navEl.appendChild(trigger);
    }
    trigger.setAttribute('aria-controls', 'dmcChatPanel');
    trigger.setAttribute('aria-expanded', 'false');

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /* ------------------------------------------------------------------
       骨架
       ------------------------------------------------------------------ */
    var shell = doc.createElement('div');
    shell.className = 'chat-widget';
    shell.innerHTML = [
        '<section class="chat-panel" id="dmcChatPanel" role="dialog" aria-label="AI 对话" aria-hidden="true">',
        '<header class="chat-head">',
        '<span class="chat-head__title"><i class="chat-head__dot" aria-hidden="true"></i>AI 助手 · 小D</span>',
        '<span class="chat-head__meta">QWEN</span>',
        '<button class="chat-head__btn" type="button" data-act="clear" aria-label="清空对话" title="清空对话">',
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">',
        '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"></path></svg></button>',
        '<button class="chat-head__btn" type="button" data-act="close" aria-label="收起对话" title="收起">',
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">',
        '<path d="M6 6l12 12M18 6L6 18"></path></svg></button>',
        '</header>',

        '<div class="chat-log" id="dmcChatLog" role="log" aria-live="polite" aria-relevant="additions text"></div>',

        '<form class="chat-form" id="dmcChatForm" autocomplete="off">',
        '<label class="sr-only" for="dmcChatInput">给 AI 发消息</label>',
        '<textarea class="chat-form__input" id="dmcChatInput" rows="1" maxlength="' + MAX_INPUT + '"',
        ' placeholder="问点什么…"></textarea>',
        '<button class="chat-form__send" type="submit">发送</button>',
        '</form>',
        '<p class="chat-foot">AI 由站内本地模型驱动，回答仅供参考</p>',
        '</section>',
    ].join('');

    /* 挂到 <html> 下：body 上有 page-enter 动画残留的 transform，
       会成为 fixed 子元素的包含块，导致面板跟着页面滚 */
    doc.documentElement.appendChild(shell);

    var panel = shell.querySelector('.chat-panel');
    var log = shell.querySelector('.chat-log');
    var form = shell.querySelector('.chat-form');
    var input = shell.querySelector('.chat-form__input');
    var sendBtn = shell.querySelector('.chat-form__send');

    /* ------------------------------------------------------------------
       历史记录
       ------------------------------------------------------------------ */
    var history = loadHistory();
    var pending = false;
    var controller = null;

    function loadHistory() {
        try {
            var raw = sessionStorage.getItem(STORAGE_KEY);
            if (!raw) return [];
            var list = JSON.parse(raw);
            if (!Array.isArray(list)) return [];
            return list.filter(function (m) {
                return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
            }).slice(-MAX_HISTORY * 2);
        } catch (e) {
            return [];
        }
    }

    function saveHistory() {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(-MAX_HISTORY * 2)));
        } catch (e) { /* 隐私模式下忽略 */ }
    }

    /* ------------------------------------------------------------------
       渲染
       ------------------------------------------------------------------ */
    function scrollDown() {
        log.scrollTop = log.scrollHeight;
    }

    function appendMsg(role, text) {
        var wrap = doc.createElement('div');
        wrap.className = 'chat-msg chat-msg--' + (role === 'user' ? 'user' : 'bot');
        var body = doc.createElement('div');
        body.className = 'chat-msg__body';
        body.textContent = text || '';
        wrap.appendChild(body);
        log.appendChild(wrap);
        scrollDown();
        return body;
    }

    function appendError(text) {
        var wrap = doc.createElement('div');
        wrap.className = 'chat-msg chat-msg--error';
        var body = doc.createElement('div');
        body.className = 'chat-msg__body';
        body.textContent = text;
        wrap.appendChild(body);
        log.appendChild(wrap);
        scrollDown();
    }

    function appendTyping() {
        var wrap = doc.createElement('div');
        wrap.className = 'chat-msg chat-msg--bot chat-msg--typing';
        wrap.innerHTML = '<div class="chat-msg__body"><span></span><span></span><span></span></div>';
        log.appendChild(wrap);
        scrollDown();
        return wrap;
    }

    function renderGreeting() {
        var wrap = doc.createElement('div');
        wrap.className = 'chat-greeting';
        wrap.innerHTML = '<p class="chat-greeting__text">' + esc(GREETING) + '</p>' +
            '<div class="chat-greeting__chips">' +
            SUGGESTIONS.map(function (s) {
                return '<button class="chat-chip" type="button">' + esc(s) + '</button>';
            }).join('') +
            '</div>';
        log.appendChild(wrap);
    }

    function renderAll() {
        log.innerHTML = '';
        if (!history.length) {
            renderGreeting();
            return;
        }
        history.forEach(function (m) { appendMsg(m.role, m.content); });
    }

    /* ------------------------------------------------------------------
       发送
       ------------------------------------------------------------------ */
    function setPending(value) {
        pending = value;
        sendBtn.disabled = value;
        panel.classList.toggle('is-pending', value);
    }

    function createSseParser(onDelta, onError) {
        var buffer = '';
        return function push(chunk) {
            buffer += chunk;
            var idx;
            while ((idx = buffer.indexOf('\n')) >= 0) {
                var line = buffer.slice(0, idx).replace(/\r$/, '');
                buffer = buffer.slice(idx + 1);
                if (line.indexOf('data:') !== 0) continue;
                var raw = line.slice(5).trim();
                if (!raw || raw === '[DONE]') continue;
                var obj;
                try { obj = JSON.parse(raw); } catch (e) { continue; }
                if (obj && typeof obj.delta === 'string' && obj.delta) onDelta(obj.delta);
                else if (obj && typeof obj.error === 'string' && obj.error) onError(obj.error);
            }
        };
    }

    function send(text) {
        text = String(text || '').trim();
        if (!text || pending) return;

        if (history.length && history[history.length - 1].role === 'user') history.pop();
        history.push({ role: 'user', content: text });
        saveHistory();

        var greeting = log.querySelector('.chat-greeting');
        if (greeting) greeting.remove();
        appendMsg('user', text);
        input.value = '';
        autoGrow();
        setPending(true);

        var typing = appendTyping();
        var replyEl = null;
        var replyText = '';
        var failed = false;

        function startReply() {
            if (replyEl) return;
            if (typing && typing.parentNode) typing.remove();
            replyEl = appendMsg('assistant', '');
        }

        function fail(message) {
            if (failed) return;
            failed = true;
            if (typing && typing.parentNode) typing.remove();
            appendError(message);
            if (DMC.toast) DMC.toast(message, 'error');
        }

        var push = createSseParser(function (delta) {
            startReply();
            replyText += delta;
            replyEl.textContent = replyText;
            scrollDown();
        }, function (message) {
            fail(message);
        });

        var payload = {
            messages: history.slice(-MAX_HISTORY),
            context: doc.title || '',
            stream: true
        };

        if (typeof fetch !== 'function') {
            fail('当前浏览器不支持 AI 对话');
            setPending(false);
            return;
        }

        controller = ('AbortController' in window) ? new AbortController() : null;
        var timer = setTimeout(function () { if (controller) controller.abort(); }, 90000);

        fetch('/api/chat', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
            body: JSON.stringify(payload),
            signal: controller ? controller.signal : undefined
        }).then(function (res) {
            if (!res.ok) {
                return res.json().catch(function () { return {}; }).then(function (data) {
                    var msg = (data && (data.msg || data.error)) || ('AI 服务暂时不可用 (' + res.status + ')');
                    throw new Error(msg);
                });
            }
            if (!res.body || typeof res.body.getReader !== 'function') {
                return res.text().then(function (whole) {
                    push(whole);
                });
            }
            var reader = res.body.getReader();
            var decoder = new TextDecoder('utf-8');
            return (function pump() {
                return reader.read().then(function (step) {
                    if (step.done) return undefined;
                    push(decoder.decode(step.value, { stream: true }));
                    return pump();
                });
            })();
        }).catch(function (err) {
            if (err && err.name === 'AbortError') fail('AI 思考超时了，请稍后再试');
            else fail((err && err.message) || '网络异常，请稍后再试');
        }).then(function () {
            clearTimeout(timer);
            controller = null;
            if (typing && typing.parentNode) typing.remove();
            if (!failed) {
                var content = replyText.trim();
                if (content) {
                    history.push({ role: 'assistant', content: content });
                    saveHistory();
                } else {
                    fail('AI 没有给出回答，请换个说法再试');
                }
            }
            setPending(false);
        });
    }

    /* ------------------------------------------------------------------
       输入框
       ------------------------------------------------------------------ */
    function autoGrow() {
        input.style.height = 'auto';
        var need = input.scrollHeight;
        input.style.height = Math.max(38, Math.min(need, 120)) + 'px';
        input.style.overflowY = need > 120 ? 'auto' : 'hidden';
    }

    input.addEventListener('input', autoGrow);

    input.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        send(input.value);
    });

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        send(input.value);
    });

    log.addEventListener('click', function (e) {
        var chip = e.target.closest ? e.target.closest('.chat-chip') : null;
        if (!chip) return;
        send(chip.textContent);
    });

    /* ------------------------------------------------------------------
       开关 / 定位
       ------------------------------------------------------------------ */
    var mobileQuery = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;

    function isMobile() {
        return !!(mobileQuery && mobileQuery.matches);
    }

    /* 桌面：面板贴在页头下方、与触发按钮右对齐；手机：交给 CSS 做底部抽屉 */
    function positionPanel() {
        if (isMobile()) {
            panel.style.removeProperty('top');
            panel.style.removeProperty('right');
            panel.style.removeProperty('height');
            return;
        }
        var btnRect = trigger.getBoundingClientRect();
        var header = doc.querySelector('.site-header');
        var headerBottom = header ? header.getBoundingClientRect().bottom : btnRect.bottom;
        var top = Math.round(Math.max(headerBottom, btnRect.bottom) + 8);
        var right = Math.max(12, Math.round(window.innerWidth - btnRect.right));
        var maxHeight = Math.max(320, window.innerHeight - top - 16);
        panel.style.top = top + 'px';
        panel.style.right = right + 'px';
        panel.style.height = Math.round(Math.min(560, maxHeight)) + 'px';
    }

    function closeMobileNav() {
        var nav = doc.querySelector('.site-nav');
        var toggle = doc.querySelector('.nav-toggle');
        if (nav && nav.classList.contains('is-open')) {
            nav.classList.remove('is-open');
            if (toggle) toggle.setAttribute('aria-expanded', 'false');
        }
    }

    function setOpen(open) {
        panel.classList.toggle('is-open', open);
        trigger.classList.toggle('is-active', open);
        trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) {
            panel.setAttribute('aria-hidden', 'false');
            closeMobileNav();
            positionPanel();
            scrollDown();
            if (!isMobile()) {
                setTimeout(function () { input.focus(); }, 180);
            }
        } else {
            // 收起时先把焦点移出面板，否则 aria-hidden 会被浏览器拒绝
            if (panel.contains(doc.activeElement)) trigger.focus({ preventScroll: true });
            input.blur();
            panel.setAttribute('aria-hidden', 'true');
        }
    }

    trigger.addEventListener('click', function (e) {
        e.preventDefault();
        setOpen(!panel.classList.contains('is-open'));
    });

    if (mobileQuery && mobileQuery.addEventListener) {
        mobileQuery.addEventListener('change', function () {
            if (panel.classList.contains('is-open')) positionPanel();
        });
    }
    window.addEventListener('resize', function () {
        if (panel.classList.contains('is-open')) positionPanel();
    });
    window.addEventListener('scroll', function () {
        if (panel.classList.contains('is-open') && !isMobile()) positionPanel();
    }, { passive: true });

    panel.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-act]') : null;
        if (!btn) return;
        if (btn.getAttribute('data-act') === 'close') setOpen(false);
        if (btn.getAttribute('data-act') === 'clear') {
            if (controller) {
                try { controller.abort(); } catch (err) { /* 忽略 */ }
            }
            history = [];
            saveHistory();
            renderAll();
            setPending(false);
            input.focus();
        }
    });

    doc.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && panel.classList.contains('is-open')) setOpen(false);
    });

    /* 点击面板外部收起（桌面下拉语义） */
    doc.addEventListener('click', function (e) {
        if (isMobile() || !panel.classList.contains('is-open')) return;
        if (e.target.closest && (e.target.closest('.chat-panel') || e.target.closest('[data-chat-open]'))) return;
        setOpen(false);
    });

    renderAll();
})();
