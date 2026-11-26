/* ==========================================================================
   文章详情：加载 / 目录 / 阅读时长 / 上下篇 / 留言
   ========================================================================== */
(function () {
    'use strict';

    var U = DMC.util;
    var qs = U.qs, qsa = U.qsa, esc = U.esc;

    var state = { post: null, comments: [] };
    var postId = new URLSearchParams(window.location.search).get('id');

    var el = {
        skeleton: qs('#articleSkeleton'),
        body: qs('#articleBody'),
        error: qs('#articleError'),
        title: qs('#postTitle'),
        meta: qs('#postMeta'),
        content: qs('#postContent'),
        tags: qs('#postTags'),
        nav: qs('#postNav'),
        tocAside: qs('#tocAside'),
        tocList: qs('#tocList'),
        copyLink: qs('#copyLink'),
        editPost: qs('#editPost'),
        count: qs('#commentCount'),
        list: qs('#commentList'),
        form: qs('#commentForm'),
        name: qs('#commentName'),
        commentContent: qs('#commentContent'),
        submit: qs('#commentSubmit')
    };

    /* ---------------- 文章 ---------------- */

    function showError(title, text) {
        if (el.skeleton) el.skeleton.hidden = true;
        if (el.body) el.body.hidden = true;
        if (el.error) {
            el.error.hidden = false;
            qs('#articleErrorTitle').textContent = title;
            qs('#articleErrorText').textContent = text;
        }
        document.title = title + ' · DMC';
    }

    function readingMinutes(html) {
        var text = String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, '');
        var n = text.length;
        return Math.max(1, Math.round(n / 400));
    }

    function metaHtml(post) {
        var items = [];
        items.push('<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="1"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>' + esc(post.date || '') + '</span>');
        items.push('<span class="dot">/</span>');
        items.push('<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M3 12h12M3 18h7"/></svg>' + esc(post.category || '未分类') + '</span>');
        items.push('<span class="dot">/</span>');
        items.push('<span>' + readingMinutes(post.content) + ' 分钟阅读</span>');
        if (post.updatedAt) {
            items.push('<span class="dot">/</span>');
            items.push('<span>更新于 ' + esc(String(post.updatedAt).slice(0, 10)) + '</span>');
        }
        return items.join('');
    }

    function renderPost(post) {
        state.post = post;
        document.title = (post.title || '文章') + ' · DMC';
        var desc = qs('meta[name="description"]');
        if (desc) desc.setAttribute('content', post.summary || '');
        if (el.title) el.title.textContent = post.title || '无题';
        if (el.meta) el.meta.innerHTML = metaHtml(post);
        if (el.content) el.content.innerHTML = post.content || '';
        if (el.tags) {
            el.tags.innerHTML = '<span class="post-card__cat">' + esc(post.category || '未分类') + '</span>';
        }
        if (el.editPost) el.editPost.href = '/write.html?id=' + encodeURIComponent(post.id);
        DMC.enhanceCode(el.content);
        buildToc();
        if (el.skeleton) el.skeleton.hidden = true;
        if (el.body) el.body.hidden = false;
        loadNeighbors();
        loadComments();
    }

    function loadPost() {
        if (!postId) { showError('未指定文章', '链接里缺少文章编号。'); return; }
        DMC.api('/api/posts?id=' + encodeURIComponent(postId)).then(function (res) {
            if (!res || !res.data) { showError('文章不存在', '它可能已被删除，或者链接不对。'); return; }
            renderPost(res.data);
        }).catch(function (err) {
            showError('加载失败', err.status === 404 ? '文章可能已被删除。' : (err.message || '网络异常，请刷新重试。'));
        });
    }

    /* ---------------- 目录 / 滚动高亮 ---------------- */

    function buildToc() {
        if (!el.content) return;
        var heads = qsa('h2, h3', el.content);
        if (!heads.length) { if (el.tocAside) el.tocAside.hidden = true; return; }
        var html = '';
        heads.forEach(function (h, i) {
            var id = h.id || ('sec-' + (i + 1));
            h.id = id;
            html += '<li><a href="#' + id + '" class="depth-' + h.tagName.charAt(1).toLowerCase() + '">' +
                esc(h.textContent || '') + '</a></li>';
        });
        if (el.tocList) el.tocList.innerHTML = html;
        if (el.tocAside) el.tocAside.hidden = false;
        spyToc(heads);
    }

    function spyToc(heads) {
        if (!('IntersectionObserver' in window)) return;
        var links = qsa('#tocList a');
        function clear() { links.forEach(function (a) { a.classList.remove('is-current'); }); }
        var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                clear();
                var link = qs('#tocList a[href="#' + entry.target.id + '"]');
                if (link) link.classList.add('is-current');
            });
        }, { rootMargin: '-90px 0px -70% 0px', threshold: 0 });
        heads.forEach(function (h) { io.observe(h); });
    }

    /* ---------------- 上下篇 ---------------- */

    function loadNeighbors() {
        if (!el.nav) return;
        DMC.api('/api/posts').then(function (res) {
            var posts = res.data || [];
            var i = posts.findIndex(function (p) { return String(p.id) === String(postId); });
            if (i < 0) return;
            var prev = posts[i - 1];
            var next = posts[i + 1];
            if (!prev && !next) return;
            var html = '';
            if (prev) {
                html += '<a class="post-nav__item" href="/article.html?id=' + encodeURIComponent(prev.id) + '">' +
                    '<span>← 上一篇</span><strong>' + esc(prev.title || '无题') + '</strong></a>';
            } else {
                html += '<span></span>';
            }
            if (next) {
                html += '<a class="post-nav__item next" href="/article.html?id=' + encodeURIComponent(next.id) + '">' +
                    '<span>下一篇 →</span><strong>' + esc(next.title || '无题') + '</strong></a>';
            }
            el.nav.innerHTML = html;
            el.nav.hidden = false;
        }).catch(function () { });
    }

    /* ---------------- 留言 ---------------- */

    function commentHtml(c) {
        var initial = (c.name || '匿').trim().charAt(0) || '匿';
        return '<div class="comment" data-cid="' + esc(c.id) + '">' +
            '<div class="comment__head">' +
            '<span class="comment__avatar">' + esc(initial) + '</span>' +
            '<span class="comment__name">' + esc(c.name || '匿名') + '</span>' +
            '<span class="comment__time">' + esc(U.fmtDate(c.date)) + '</span>' +
            '</div>' +
            '<div class="comment__body">' + esc(c.content || '') + '</div>' +
            '<button class="comment__del" type="button" data-cdel="' + esc(c.id) + '" title="删除留言" aria-label="删除留言">✕</button>' +
            '</div>';
    }

    function renderComments() {
        if (!el.list) return;
        if (!state.comments.length) {
            el.list.innerHTML = '<div class="empty-state"><strong>还没有留言</strong>沙发空着，来说两句。</div>';
        } else {
            el.list.innerHTML = state.comments.map(commentHtml).join('');
            qsa('[data-cdel]', el.list).forEach(function (btn) {
                btn.addEventListener('click', function () { removeComment(Number(btn.getAttribute('data-cdel'))); });
            });
        }
        if (el.count) el.count.textContent = state.comments.length + ' 条';
    }

    function loadComments() {
        DMC.api('/api/comments?postId=' + encodeURIComponent(postId)).then(function (res) {
            state.comments = res.data || [];
            renderComments();
        }).catch(function () {
            if (el.list) el.list.innerHTML = '<div class="empty-state"><strong>留言加载失败</strong>稍后刷新试试。</div>';
        });
    }

    function removeComment(id) {
        if (!window.confirm('确定删除这条留言？')) return;
        DMC.api('/api/comments', { method: 'DELETE', body: { id: id } }).then(function () {
            state.comments = state.comments.filter(function (c) { return c.id !== id; });
            renderComments();
            DMC.toast('留言已删除');
        }).catch(function (err) { DMC.error(err.message || '删除失败'); });
    }

    function bindCommentForm() {
        if (!el.form) return;
        el.form.addEventListener('submit', function (e) {
            e.preventDefault();
            var content = (el.commentContent.value || '').trim();
            var name = (el.name.value || '').trim();
            var field = el.commentContent.closest('.field');
            if (!content) {
                if (field) field.classList.add('has-error');
                el.commentContent.focus();
                return;
            }
            if (field) field.classList.remove('has-error');
            el.submit.classList.add('is-loading');
            el.submit.disabled = true;
            DMC.api('/api/comments', {
                method: 'POST',
                body: {
                    postId: Number(postId),
                    name: name,
                    content: content,
                    website: (el.form.querySelector('[name="website"]') || {}).value || ''
                }
            }).then(function (res) {
                var c = res.comment || res.data;
                if (c) state.comments.push(c);
                el.commentContent.value = '';
                renderComments();
                DMC.toast('留言成功');
            }).catch(function (err) {
                DMC.error(err.message || '留言失败');
            }).then(function () {
                el.submit.classList.remove('is-loading');
                el.submit.disabled = false;
            });
        });
        if (el.commentContent) {
            el.commentContent.addEventListener('input', function () {
                el.commentContent.closest('.field').classList.remove('has-error');
            });
        }
    }

    /* ---------------- 其它交互 ---------------- */

    function bindActions() {
        if (el.copyLink) {
            el.copyLink.addEventListener('click', function () {
                var text = window.location.href;
                (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
                    DMC.toast('链接已复制');
                }, function () {
                    DMC.toast('复制失败，请手动复制地址栏', 'error');
                });
            });
        }
    }

    function init() {
        bindActions();
        bindCommentForm();
        loadPost();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
