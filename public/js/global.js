/* ==========================================================================
   DMC 博客 · 全局脚本
   启动遮罩 / 页面转场 / 请求封装 / 提示条 / 登录态 / 滚动显现 / 内容增强
   无第三方依赖；有 vendor/highlight.min.js 时自动代码高亮
   ========================================================================== */
(function () {
    'use strict';

    var doc = document;
    var root = doc.documentElement;
    var DMC = (window.DMC = window.DMC || {});
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var BOOT_KEY = 'dmc-booted';

    /* ------------------------------------------------------------------
       基础工具
       ------------------------------------------------------------------ */
    function qs(sel, ctx) { return (ctx || doc).querySelector(sel); }
    function qsa(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
    function on(el, ev, fn, opts) { if (el) el.addEventListener(ev, fn, opts); }
    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function debounce(fn, wait) {
        var t;
        return function () {
            var ctx = this, args = arguments;
            clearTimeout(t);
            t = setTimeout(function () { fn.apply(ctx, args); }, wait || 180);
        };
    }
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function fmtDate(input) {
        if (!input) return '';
        var d = /^\d{4}-\d{2}-\d{2}$/.test(input) ? new Date(input + 'T00:00:00') : new Date(input);
        if (isNaN(d.getTime())) return String(input).slice(0, 10);
        return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
    }
    function fmtDateTime(input) {
        if (!input) return '';
        var d = new Date(input);
        if (isNaN(d.getTime())) return String(input).slice(0, 16).replace('T', ' ');
        return fmtDate(d.toISOString().slice(0, 10)) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }
    function timedFetch(url, opts, timeout) {
        var ctrl = ('AbortController' in window) ? new AbortController() : null;
        var timer;
        var cfg = Object.assign({}, opts || {});
        if (ctrl) {
            cfg.signal = ctrl.signal;
            timer = setTimeout(function () { ctrl.abort(); }, timeout || 12000);
        }
        return fetch(url, cfg).then(function (res) {
            if (timer) clearTimeout(timer);
            return res;
        }, function (err) {
            if (timer) clearTimeout(timer);
            throw err;
        });
    }

    /* ------------------------------------------------------------------
       请求封装
       ------------------------------------------------------------------ */
    function api(path, opts) {
        opts = opts || {};
        var init = {
            method: opts.method || 'GET',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' }
        };
        if (opts.body != null) init.body = JSON.stringify(opts.body);
        return timedFetch(path, init, opts.timeout || 15000).then(function (res) {
            return res.json().catch(function () { return { success: false, msg: '响应格式异常' }; })
                .then(function (data) {
                    data = data || {};
                    data._status = res.status;
                    data._ok = res.ok;
                    if (!res.ok) {
                        var err = new Error(data.msg || data.error || ('请求失败 (' + res.status + ')'));
                        err.status = res.status;
                        err.data = data;
                        throw err;
                    }
                    return data;
                });
        });
    }
    DMC.api = api;

    /* ------------------------------------------------------------------
       提示条
       ------------------------------------------------------------------ */
    var toastStack = null;
    function ensureToastStack() {
        if (toastStack && doc.body.contains(toastStack)) return toastStack;
        toastStack = doc.createElement('div');
        toastStack.className = 'toast-stack';
        toastStack.setAttribute('aria-live', 'polite');
        doc.body.appendChild(toastStack);
        return toastStack;
    }
    function toast(message, type, duration) {
        var stack = ensureToastStack();
        var el = doc.createElement('div');
        el.className = 'toast toast--' + (type === 'error' ? 'error' : 'success');
        el.setAttribute('role', 'status');
        el.innerHTML = '<span>' + esc(message) + '</span>';
        stack.appendChild(el);
        requestAnimationFrame(function () { el.classList.add('is-in'); });
        setTimeout(function () {
            el.classList.add('is-out');
            setTimeout(function () { el.remove(); }, 420);
        }, duration || 3200);
    }
    DMC.toast = toast;
    DMC.error = function (m) { toast(m, 'error'); };

    /* ------------------------------------------------------------------
       启动遮罩（wodniack 式：全屏 intro → 计数 → 面板擦除）
       ------------------------------------------------------------------ */
    var boot = qs('.boot');
    var bootDone = false;

    function finishBoot() {
        if (bootDone) return;
        bootDone = true;
        try { sessionStorage.setItem(BOOT_KEY, '1'); } catch (e) { }
        if (!boot) {
            root.classList.remove('is-booting');
            root.classList.add('is-entering');
            return;
        }
        var bar = qs('.boot__bar i', boot);
        var count = qs('.boot__count strong', boot);
        if (bar) bar.style.width = '100%';
        if (count) count.textContent = '100';
        boot.classList.add('is-done');
        setTimeout(function () {
            root.classList.remove('is-booting');
            root.classList.add('is-entering');
            boot.setAttribute('hidden', '');
            boot.style.display = 'none';
        }, 1150);
    }

    function runBoot() {
        if (!boot) return;
        if (reduced) { finishBoot(); return; }
        var count = qs('.boot__count strong', boot);
        var bar = qs('.boot__bar i', boot);
        var lines = qsa('.boot__status i', boot);
        var start = performance.now();
        var progress = 0;
        var target = 0.92;
        var loaded = false;

        function setStatus(i) {
            if (!lines[i]) return;
            lines[i].classList.add('done');
        }

        function tick(now) {
            var elapsed = now - start;
            // 前 420ms 加速到 60%，之后缓慢逼近 95%，页面 load 后补满
            if (elapsed < 420) progress += (target * 0.6 - progress) * 0.35;
            else progress += (target - progress) * 0.06;
            if (loaded) target = 1;
            if (loaded && progress > 0.985) progress = 1;
            var shown = Math.min(100, Math.round(progress * 100));
            if (count) count.textContent = pad(shown);
            if (bar) bar.style.width = shown + '%';
            if (shown >= 35) setStatus(0);
            if (shown >= 72) setStatus(1);
            if (shown >= 96) setStatus(2);
            if (shown >= 100) { finishBoot(); return; }
            requestAnimationFrame(tick);
        }

        // 页面完全加载但至少展示 780ms，最多 2400ms
        function maybeLoaded() {
            loaded = true;
        }
        if (doc.readyState === 'complete') setTimeout(maybeLoaded, 260);
        else on(window, 'load', maybeLoaded);
        setTimeout(maybeLoaded, 2400);
        setTimeout(function () { if (!loaded) maybeLoaded(); }, 780);
        requestAnimationFrame(tick);
    }

    /* ------------------------------------------------------------------
       页面转场
       ------------------------------------------------------------------ */
    var leaving = false;
    function leaveTo(href) {
        if (leaving) return;
        leaving = true;
        root.classList.add('is-leaving');
        setTimeout(function () { window.location.href = href; }, reduced ? 0 : 260);
    }
    function attachTransitions() {
        on(doc, 'click', function (e) {
            var a = e.target.closest && e.target.closest('a');
            if (!a) return;
            var href = a.getAttribute('href');
            if (!href || href.charAt(0) === '#' || a.target === '_blank' || a.hasAttribute('download')) return;
            if (a.origin && a.origin !== window.location.origin) return;
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            if (href.indexOf('mailto:') === 0 || href.indexOf('javascript:') === 0) return;
            // 同页锚点不转场
            var samePath = a.pathname === window.location.pathname;
            if (samePath && a.hash) return;
            e.preventDefault();
            leaveTo(a.href);
        });
    }

    /* ------------------------------------------------------------------
       登录态 / 导航
       ------------------------------------------------------------------ */
    var meCache = null;
    function getMe() {
        if (meCache) return Promise.resolve(meCache);
        return api('/api/me').then(function (r) {
            meCache = (r && r.data) || { loggedIn: false, username: null };
            return meCache;
        }, function () {
            meCache = { loggedIn: false, username: null };
            return meCache;
        });
    }
    function applyAuthState(me) {
        if (!me) return;
        doc.body.classList.toggle('is-admin', !!me.loggedIn);
        qsa('[data-auth="admin"]').forEach(function (el) {
            el.hidden = !me.loggedIn;
        });
        qsa('[data-auth="guest"]').forEach(function (el) {
            el.hidden = !!me.loggedIn;
        });
        qsa('[data-username]').forEach(function (el) {
            el.textContent = me.username || '';
        });
    }
    DMC.me = getMe;

    /* 移动端导航 */
    function attachNav() {
        var toggle = qs('.nav-toggle');
        var nav = qs('.site-nav');
        if (!toggle || !nav) return;
        on(toggle, 'click', function () {
            var open = nav.classList.toggle('is-open');
            toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
        qsa('.site-nav a', nav).forEach(function (a) {
            on(a, 'click', function () {
                nav.classList.remove('is-open');
                toggle.setAttribute('aria-expanded', 'false');
            });
        });
    }

    /* 当前导航高亮 */
    function markActiveNav() {
        var path = window.location.pathname.replace(/\/$/, '') || '/index.html';
        qsa('.site-nav a').forEach(function (a) {
            var href = (a.getAttribute('href') || '').replace(/\/$/, '');
            if (!href) return;
            if (href === path || (path === '/' && href === '/index.html')) a.classList.add('is-active');
        });
    }

    /* ------------------------------------------------------------------
       滚动显现 / 阅读进度 / 回到顶部
       ------------------------------------------------------------------ */
    var revealObserver = null;
    function attachReveal(scope) {
        var items = qsa('[data-reveal], .reveal', scope || doc);
        if (!items.length) return;
        if (!('IntersectionObserver' in window) || reduced) {
            items.forEach(function (el) { el.classList.add('is-in'); });
            return;
        }
        if (!revealObserver) {
            revealObserver = new IntersectionObserver(function (entries) {
                entries.forEach(function (entry) {
                    if (!entry.isIntersecting) return;
                    entry.target.classList.add('is-in');
                    revealObserver.unobserve(entry.target);
                });
            }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
        }
        items.forEach(function (el, i) {
            if (el.classList.contains('is-in') || el.dataset.revealBound === '1') return;
            el.dataset.revealBound = '1';
            if (!el.style.getPropertyValue('--reveal-delay')) {
                el.style.setProperty('--reveal-delay', Math.min(i % 8, 6) * 60 + 'ms');
            }
            revealObserver.observe(el);
        });
    }
    DMC.refreshReveal = function (scope) { attachReveal(scope); };

    function attachScrollUI() {
        var bar = qs('#readProgress');
        var toTop = qs('.to-top');
        if (toTop) on(toTop, 'click', function () {
            window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
        });
        var ticking = false;
        function update() {
            ticking = false;
            var y = window.scrollY || doc.documentElement.scrollTop;
            if (bar) {
                var h = doc.documentElement.scrollHeight - window.innerHeight;
                var p = h > 0 ? Math.min(1, y / h) : 0;
                bar.style.transform = 'scaleX(' + p + ')';
            }
            if (toTop) toTop.classList.toggle('is-visible', y > 640);
        }
        on(window, 'scroll', function () {
            if (ticking) return;
            ticking = true;
            requestAnimationFrame(update);
        }, { passive: true });
        update();
    }

    /* ------------------------------------------------------------------
       内容增强：代码高亮 + 代码框工具条 + 图片灯箱 + 图片渐显
       ------------------------------------------------------------------ */
    function enhanceCode(rootEl) {
        var blocks = qsa('pre > code', rootEl || doc);
        blocks.forEach(function (code) {
            var pre = code.parentElement;
            if (!pre || pre.closest('.code-block')) return;
            // 高亮
            if (window.hljs) {
                try { window.hljs.highlightElement(code); } catch (e) { }
            }
            var lang = '';
            var cls = code.className || '';
            var m = cls.match(/language-([\w#+-]+)/i);
            if (m) lang = m[1];
            var wrap = doc.createElement('div');
            wrap.className = 'code-block';
            var bar = doc.createElement('div');
            bar.className = 'code-block__bar';
            bar.innerHTML = '<span class="code-block__lang">' + esc(lang || 'code') + '</span>' +
                '<button type="button" class="code-block__copy">复制</button>';
            pre.parentNode.insertBefore(wrap, pre);
            wrap.appendChild(bar);
            wrap.appendChild(pre);
        });

        // 宽表格放进可横向滚动的容器，避免撑破文章卡片
        var tables = qsa('table', rootEl || doc);
        tables.forEach(function (table) {
            if (table.closest('.table-wrap')) return;
            var box = doc.createElement('div');
            box.className = 'table-wrap';
            table.parentNode.insertBefore(box, table);
            box.appendChild(table);
        });
    }

    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            var ta = doc.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
            doc.body.appendChild(ta);
            ta.select();
            try {
                doc.execCommand('copy');
                resolve();
            } catch (e) {
                reject(e);
            }
            ta.remove();
        });
    }

    function attachContentEvents() {
        on(doc, 'click', function (e) {
            var btn = e.target.closest && e.target.closest('.code-block__copy');
            if (btn) {
                var pre = btn.closest('.code-block').querySelector('pre');
                copyText(pre ? pre.innerText : '').then(function () {
                    btn.textContent = '已复制';
                    btn.classList.add('is-done');
                    setTimeout(function () {
                        btn.textContent = '复制';
                        btn.classList.remove('is-done');
                    }, 1800);
                }, function () { DMC.error('复制失败，请手动选择'); });
                return;
            }
            var img = e.target.closest && e.target.closest('.prose img, [data-lightbox]');
            if (img && img.tagName === 'IMG') {
                e.preventDefault();
                openLightbox(img.getAttribute('src'), img.getAttribute('alt'));
            }
        });
    }

    var lb = null;
    function ensureLightbox() {
        if (lb) return lb;
        lb = doc.createElement('div');
        lb.className = 'lightbox';
        lb.innerHTML = '<button type="button" class="lightbox__close" aria-label="关闭">✕</button>' +
            '<img alt=""><div class="lightbox__caption"></div>';
        doc.body.appendChild(lb);
        on(lb, 'click', function (e) {
            if (e.target === lb || e.target.classList.contains('lightbox__close') || e.target.tagName === 'IMG' && e.target === lb.querySelector('img')) {
                closeLightbox();
            }
        });
        on(doc, 'keydown', function (e) {
            if (e.key === 'Escape') closeLightbox();
        });
        return lb;
    }
    function openLightbox(src, alt) {
        if (!src) return;
        var box = ensureLightbox();
        box.querySelector('img').src = src;
        box.querySelector('.lightbox__caption').textContent = alt || '';
        box.classList.add('is-open');
        doc.body.classList.add('is-locked');
    }
    function closeLightbox() {
        if (!lb) return;
        lb.classList.remove('is-open');
        doc.body.classList.remove('is-locked');
    }
    DMC.lightbox = openLightbox;

    function attachImageReveal() {
        qsa('img.img-reveal').forEach(function (img) {
            if (img.complete && img.naturalWidth) {
                img.classList.add('is-loaded');
            } else {
                on(img, 'load', function () { img.classList.add('is-loaded'); });
                on(img, 'error', function () { img.classList.add('is-loaded'); });
            }
        });
    }

    /* ------------------------------------------------------------------
       搜索高亮
       ------------------------------------------------------------------ */
    function highlightKeyword(container, kw) {
        if (!kw || !container) return;
        var walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
        var nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(function (node) {
            var text = node.nodeValue;
            var idx = text.toLowerCase().indexOf(kw.toLowerCase());
            if (idx === -1) return;
            var frag = doc.createDocumentFragment();
            var rest = text;
            var lower = kw.toLowerCase();
            while (true) {
                var at = rest.toLowerCase().indexOf(lower);
                if (at === -1) break;
                frag.appendChild(doc.createTextNode(rest.slice(0, at)));
                var mark = doc.createElement('mark');
                mark.textContent = rest.slice(at, at + kw.length);
                mark.style.cssText = 'background:rgba(242,177,52,.55);color:inherit;padding:0 1px';
                frag.appendChild(mark);
                rest = rest.slice(at + kw.length);
            }
            frag.appendChild(doc.createTextNode(rest));
            node.parentNode.replaceChild(frag, node);
        });
    }
    DMC.highlight = highlightKeyword;

    /* ------------------------------------------------------------------
       启动
       ------------------------------------------------------------------ */
    DMC.util = {
        qs: qs, qsa: qsa, on: on, esc: esc, debounce: debounce,
        fmtDate: fmtDate, fmtDateTime: fmtDateTime, pad: pad, reduced: reduced
    };
    DMC.enhanceCode = enhanceCode;

    function init() {
        attachTransitions();
        attachNav();
        markActiveNav();
        attachContentEvents();
        attachImageReveal();
        attachScrollUI();
        attachReveal();
        getMe().then(applyAuthState);

        // 启动动画
        if (root.classList.contains('is-booting')) runBoot();
        else root.classList.add('is-entering');

        // 统一的请求错误提示
        window.addEventListener('unhandledrejection', function (e) {
            var err = e.reason;
            if (err && err.status) {
                toast(err.message || '请求失败', 'error');
                e.preventDefault();
            }
        });
    }

    if (doc.readyState === 'loading') on(doc, 'DOMContentLoaded', init);
    else init();
})();
