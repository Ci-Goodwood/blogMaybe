/* ==========================================================================
   留言板：全站留言列表 / 游客发言
   ========================================================================== */
(function () {
    'use strict';

    var U = DMC.util;
    var qs = U.qs, qsa = U.qsa, esc = U.esc;

    var state = { comments: [], posts: {}, admin: false };

    var el = {
        list: qs('#commentList'),
        total: qs('#totalComments'),
        stateEl: qs('#commentState'),
        form: qs('#commentForm'),
        name: qs('#commentName'),
        content: qs('#commentContent'),
        submit: qs('#commentSubmit')
    };

    /* ---------------- 渲染 ---------------- */

    function sourceTag(c) {
        if (!c.postId) return '<span class="post-card__cat" style="margin:0">留言板</span>';
        var title = state.posts[c.postId];
        if (!title) return '';
        return '<a class="post-card__cat" style="margin:0;text-decoration:none" href="/article.html?id=' +
            encodeURIComponent(c.postId) + '">来自《' + esc(title) + '》</a>';
    }

    function commentHtml(c) {
        var initial = (c.name || '匿').trim().charAt(0) || '匿';
        var del = state.admin
            ? '<button class="comment__del" type="button" data-cdel="' + esc(c.id) + '" aria-label="删除">✕</button>'
            : '';
        return '<div class="comment" data-cid="' + esc(c.id) + '">' +
            '<div class="comment__head">' +
            '<span class="comment__avatar">' + esc(initial) + '</span>' +
            '<span class="comment__name">' + esc(c.name || '匿名') + '</span>' +
            sourceTag(c) +
            '<span class="comment__time">' + esc(U.fmtDate(c.date)) + '</span>' +
            '</div>' +
            '<div class="comment__body">' + esc(c.content || '') + '</div>' +
            del +
            '</div>';
    }

    function render() {
        if (el.total) el.total.textContent = String(state.comments.length);
        if (el.stateEl) el.stateEl.textContent = state.comments.length ? '共 ' + state.comments.length + ' 条' : '';
        if (!state.comments.length) {
            el.list.innerHTML = '<div class="empty-state"><strong>还没有留言</strong>第一个说点什么的人是你。</div>';
            return;
        }
        el.list.innerHTML = state.comments.map(commentHtml).join('');
        qsa('[data-cdel]', el.list).forEach(function (btn) {
            btn.addEventListener('click', function () {
                removeComment(Number(btn.getAttribute('data-cdel')));
            });
        });
        if (DMC.refreshReveal) DMC.refreshReveal(el.list);
    }

    /* ---------------- 数据 ---------------- */

    function loadPosts() {
        return DMC.api('/api/posts').then(function (res) {
            (res.data || []).forEach(function (p) { state.posts[p.id] = p.title; });
        }).catch(function () { });
    }

    function loadComments() {
        return DMC.api('/api/comments').then(function (res) {
            state.comments = res.data || [];
            render();
        }).catch(function (err) {
            el.list.innerHTML = '<div class="empty-state"><strong>留言加载失败</strong>' +
                esc(err.message || '稍后刷新试试') + '</div>';
        });
    }

    function removeComment(id) {
        if (!window.confirm('确定删除这条留言？')) return;
        DMC.api('/api/comments', { method: 'DELETE', body: { id: id } }).then(function () {
            state.comments = state.comments.filter(function (c) { return c.id !== id; });
            render();
            DMC.toast('留言已删除');
        }).catch(function (err) { DMC.error(err.message || '删除失败'); });
    }

    /* ---------------- 发言 ---------------- */

    function bindForm() {
        if (!el.form) return;
        el.form.addEventListener('submit', function (e) {
            e.preventDefault();
            var content = (el.content.value || '').trim();
            var name = (el.name.value || '').trim();
            var field = el.content.closest('.field');
            if (!content) {
                if (field) field.classList.add('has-error');
                el.content.focus();
                return;
            }
            if (field) field.classList.remove('has-error');
            el.submit.classList.add('is-loading');
            el.submit.disabled = true;
            DMC.api('/api/comments', {
                method: 'POST',
                body: {
                    postId: null,
                    name: name,
                    content: content,
                    website: (el.form.querySelector('[name="website"]') || {}).value || ''
                }
            }).then(function (res) {
                var c = res.comment || res.data;
                if (c) state.comments.unshift(c);
                el.content.value = '';
                render();
                DMC.toast('留言成功');
            }).catch(function (err) {
                DMC.error(err.message || '留言失败');
            }).then(function () {
                el.submit.classList.remove('is-loading');
                el.submit.disabled = false;
            });
        });
        if (el.content) {
            el.content.addEventListener('input', function () {
                el.content.closest('.field').classList.remove('has-error');
            });
        }
    }

    /* ---------------- 启动 ---------------- */

    function init() {
        bindForm();
        DMC.me().then(function (me) {
            state.admin = !!(me && me.loggedIn);
            return Promise.all([loadPosts(), loadComments()]);
        });
        // 若鉴权晚于留言返回，补一次渲染以显示删除按钮
        setTimeout(function () { if (state.admin) render(); }, 1200);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
