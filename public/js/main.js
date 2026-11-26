/* ==========================================================================
   首页：文章列表 / 分类筛选 / 搜索 / 分页 / 管理员删除
   ========================================================================== */
(function () {
    'use strict';

    var U = DMC.util;
    var qs = U.qs, qsa = U.qsa, esc = U.esc;

    var state = {
        posts: [],
        keyword: '',
        category: '',
        page: 1,
        size: 5,
        admin: false
    };

    var el = {
        list: qs('#postList'),
        pager: qs('#pagination'),
        count: qs('#listCount'),
        tabs: qs('#filterTabs'),
        form: qs('#searchForm'),
        input: qs('#searchInput'),
        statPosts: qs('#statPosts'),
        statCats: qs('#statCats'),
        statCmts: qs('#statCmts')
    };

    /* ---------------- 数据 ---------------- */

    function loadPosts() {
        return DMC.api('/api/posts').then(function (res) {
            state.posts = (res.data || []).slice();
            renderStats();
            renderTabs();
            render();
        }).catch(function (err) {
            if (el.list) {
                el.list.innerHTML = '<div class="empty-state"><strong>加载失败</strong>' +
                    esc(err.message || '网络异常') + '</div>';
            }
        });
    }

    function loadCommentCount() {
        DMC.api('/api/comments').then(function (res) {
            var n = (res.data || []).length;
            if (el.statCmts) el.statCmts.textContent = n >= 200 ? '200+' : String(n);
        }).catch(function () { if (el.statCmts) el.statCmts.textContent = '0'; });
    }

    function renderStats() {
        if (el.statPosts) el.statPosts.textContent = String(state.posts.length);
        if (el.statCats) {
            var cats = {};
            state.posts.forEach(function (p) { cats[p.category || '未分类'] = 1; });
            el.statCats.textContent = String(Object.keys(cats).length);
        }
    }

    function renderTabs() {
        if (!el.tabs) return;
        var cats = {};
        state.posts.forEach(function (p) { cats[p.category || '未分类'] = 1; });
        var names = Object.keys(cats).sort();
        var html = '<button class="chip' + (state.category === '' ? ' is-on' : '') +
            '" type="button" data-cat="">全部</button>';
        names.forEach(function (name) {
            html += '<button class="chip' + (state.category === name ? ' is-on' : '') +
                '" type="button" data-cat="' + esc(name) + '">' + esc(name) + '</button>';
        });
        el.tabs.innerHTML = html;
    }

    /* ---------------- 过滤与渲染 ---------------- */

    function filtered() {
        var kw = state.keyword.trim().toLowerCase();
        return state.posts.filter(function (p) {
            if (state.category && (p.category || '未分类') !== state.category) return false;
            if (!kw) return true;
            var hay = ((p.title || '') + ' ' + (p.summary || '') + ' ' + (p.category || '')).toLowerCase();
            return hay.indexOf(kw) !== -1;
        });
    }

    function dayOf(date) {
        if (!date) return '--';
        var m = String(date).match(/(\d{4})-(\d{2})-(\d{2})/);
        return m ? String(Number(m[3])) : '--';
    }

    function yearMonth(date) {
        if (!date) return '';
        var m = String(date).match(/(\d{4})-(\d{2})/);
        return m ? m[1] + '.' + m[2] : '';
    }

    function cardHtml(post, i) {
        var href = '/article.html?id=' + encodeURIComponent(post.id);
        var adminOps = state.admin
            ? '<span class="post-card__admin">' +
              '<a class="icon-btn" href="/write.html?id=' + encodeURIComponent(post.id) + '" title="编辑文章" aria-label="编辑">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg></a>' +
              '<button class="icon-btn icon-btn--danger" type="button" data-del="' + esc(post.id) + '" title="删除文章" aria-label="删除">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>' +
              '</span>'
            : '';
        return '<article class="post-card" data-reveal data-id="' + esc(post.id) + '">' +
            '<div class="post-card__date">' +
            '<b>' + esc(dayOf(post.date)) + '</b>' +
            '<span>' + esc(yearMonth(post.date)) + '</span>' +
            '</div>' +
            '<div class="post-card__body">' +
            '<span class="post-card__cat">' + esc(post.category || '未分类') + '</span>' +
            '<h3 class="post-card__title"><a href="' + href + '">' + esc(post.title || '无题') + '</a></h3>' +
            '<p class="post-card__summary">' + esc(post.summary || '') + '</p>' +
            '<div class="post-card__foot">' +
            '<a class="post-card__more" href="' + href + '">阅读全文 <i>→</i></a>' +
            adminOps +
            '</div></div></article>';
    }

    function render() {
        if (!el.list) return;
        var list = filtered();
        var totalPage = Math.max(1, Math.ceil(list.length / state.size));
        if (state.page > totalPage) state.page = totalPage;
        var start = (state.page - 1) * state.size;
        var pageData = list.slice(start, start + state.size);

        if (!pageData.length) {
            var emptyText = state.keyword || state.category ? '没有匹配的文章' : '还没有文章，去写第一篇吧';
            el.list.innerHTML = '<div class="empty-state"><strong>空</strong>' + esc(emptyText) + '</div>';
        } else {
            el.list.innerHTML = pageData.map(cardHtml).join('');
            if (state.keyword) {
                qsa('.post-card__title, .post-card__summary', el.list).forEach(function (node) {
                    DMC.highlight(node, state.keyword.trim());
                });
            }
            if (DMC.refreshReveal) DMC.refreshReveal(el.list);
        }

        if (el.count) {
            el.count.textContent = state.keyword || state.category
                ? ('筛选 ' + list.length + ' / ' + state.posts.length)
                : ('共 ' + state.posts.length + ' 篇');
        }
        renderPager(totalPage);
        bindDelete();
        bindCardHover();
    }

    function renderPager(totalPage) {
        if (!el.pager) return;
        if (totalPage <= 1) { el.pager.innerHTML = ''; return; }
        var html = '';
        var prev = state.page - 1;
        html += '<button class="page-btn" type="button" data-page="' + prev + '"' + (prev < 1 ? ' disabled' : '') + '>上一页</button>';
        for (var i = 1; i <= totalPage; i++) {
            if (totalPage > 7 && i !== 1 && i !== totalPage && Math.abs(i - state.page) > 1) {
                if (i === 2 || i === totalPage - 1) html += '<span class="page-btn" aria-hidden="true" style="border:0;background:none;pointer-events:none">…</span>';
                continue;
            }
            html += '<button class="page-btn' + (i === state.page ? ' is-on' : '') + '" type="button" data-page="' + i + '">' + i + '</button>';
        }
        var next = state.page + 1;
        html += '<button class="page-btn" type="button" data-page="' + next + '"' + (next > totalPage ? ' disabled' : '') + '>下一页</button>';
        el.pager.innerHTML = html;
    }

    function scrollToList() {
        var head = qs('#postHeading');
        if (!head) return;
        var top = head.getBoundingClientRect().top + window.scrollY - 90;
        window.scrollTo({ top: top, behavior: U.reduced ? 'auto' : 'smooth' });
    }

    function bindDelete() {
        qsa('[data-del]', el.list).forEach(function (btn) {
            btn.addEventListener('click', function () {
                var id = Number(btn.getAttribute('data-del'));
                var card = btn.closest('.post-card');
                var title = card ? (card.querySelector('.post-card__title') || {}).textContent : '这篇文章';
                if (!window.confirm('确定删除《' + (title || '').trim() + '》？此操作不可恢复。')) return;
                btn.disabled = true;
                DMC.api('/api/posts', { method: 'DELETE', body: { id: id } }).then(function () {
                    DMC.toast('文章已删除');
                    state.posts = state.posts.filter(function (p) { return p.id !== id; });
                    renderStats();
                    renderTabs();
                    render();
                }).catch(function (err) {
                    btn.disabled = false;
                    DMC.error(err.message || '删除失败');
                });
            });
        });
    }

    /* 卡片轻微跟随（桌面端，磁吸质感） */
    function bindCardHover() {
        if (U.reduced || window.matchMedia('(hover: none)').matches) return;
        qsa('.post-card', el.list).forEach(function (card) {
            card.addEventListener('pointermove', function (e) {
                var r = card.getBoundingClientRect();
                var dx = (e.clientX - r.left) / r.width - 0.5;
                var dy = (e.clientY - r.top) / r.height - 0.5;
                card.style.transform = 'translate(' + (-3 + dx * 4).toFixed(2) + 'px,' + (-3 + dy * 4).toFixed(2) + 'px)';
            });
            card.addEventListener('pointerleave', function () {
                card.style.transform = '';
            });
        });
    }

    /* ---------------- 事件 ---------------- */

    function bindEvents() {
        if (el.form) {
            el.form.addEventListener('submit', function (e) {
                e.preventDefault();
                state.keyword = el.input ? el.input.value : '';
                state.page = 1;
                render();
            });
        }
        if (el.input) {
            el.input.addEventListener('input', U.debounce(function () {
                state.keyword = el.input.value;
                state.page = 1;
                render();
            }, 220));
        }
        if (el.tabs) {
            el.tabs.addEventListener('click', function (e) {
                var chip = e.target.closest('.chip');
                if (!chip) return;
                state.category = chip.getAttribute('data-cat') || '';
                state.page = 1;
                qsa('.chip', el.tabs).forEach(function (c) { c.classList.remove('is-on'); });
                chip.classList.add('is-on');
                render();
            });
        }
        if (el.pager) {
            el.pager.addEventListener('click', function (e) {
                var btn = e.target.closest('.page-btn');
                if (!btn || btn.disabled) return;
                var page = Number(btn.getAttribute('data-page'));
                if (!page) return;
                state.page = page;
                render();
                scrollToList();
            });
        }
    }

    /* ---------------- 启动 ---------------- */

    function init() {
        bindEvents();
        DMC.me().then(function (me) {
            state.admin = !!(me && me.loggedIn);
            return loadPosts();
        });
        loadCommentCount();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
