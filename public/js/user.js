/* ==========================================================================
   用户中心：账号信息 / 我的文章 / 修改密码 / 退出登录
   ========================================================================== */
(function () {
    'use strict';

    var U = DMC.util;
    var qs = U.qs, qsa = U.qsa, esc = U.esc;

    var el = {
        avatar: qs('#profileAvatar'),
        name: qs('#profileName'),
        postCount: qs('#userPostCount'),
        commentCount: qs('#userCommentCount'),
        posts: qs('#myPosts'),
        sessionInfo: qs('#sessionInfo'),
        oldPassword: qs('#oldPassword'),
        newPassword: qs('#newPassword'),
        confirmPassword: qs('#confirmPassword'),
        passwordForm: qs('#passwordForm'),
        passwordBtn: qs('#passwordBtn'),
        logout: qs('#logoutBtn')
    };

    var posts = [];

    /* ---------------- 账号 ---------------- */

    function loadMe() {
        return DMC.me().then(function (me) {
            if (!me || !me.loggedIn) {
                window.location.replace('/login.html?next=' + encodeURIComponent('/user.html'));
                return null;
            }
            if (el.name) el.name.textContent = me.username || 'DMC';
            if (el.avatar) el.avatar.textContent = (me.username || 'DM').slice(0, 2).toUpperCase();
            if (el.sessionInfo) el.sessionInfo.textContent = '已登录 · ' + (me.username || '');
            return me;
        });
    }

    /* ---------------- 我的文章 ---------------- */

    function renderPosts() {
        if (!el.posts) return;
        if (!posts.length) {
            el.posts.innerHTML = '<div class="empty-state"><strong>还没有文章</strong>去写第一篇吧。</div>';
            return;
        }
        el.posts.innerHTML = posts.map(function (p) {
            return '<div class="my-post" data-id="' + esc(p.id) + '">' +
                '<div>' +
                '<a class="my-post__title" href="/article.html?id=' + encodeURIComponent(p.id) + '">' + esc(p.title || '无题') + '</a>' +
                '<span class="my-post__meta">' + esc(p.date || '') + ' · ' + esc(p.category || '未分类') + '</span>' +
                '</div>' +
                '<div class="my-post__ops">' +
                '<a class="btn btn--ghost btn--sm" href="/write.html?id=' + encodeURIComponent(p.id) + '">编辑</a>' +
                '<button class="btn btn--danger btn--sm" type="button" data-del="' + esc(p.id) + '">删除</button>' +
                '</div></div>';
        }).join('');
        qsa('[data-del]', el.posts).forEach(function (btn) {
            btn.addEventListener('click', function () { removePost(Number(btn.getAttribute('data-del')), btn); });
        });
    }

    function removePost(id, btn) {
        var post = posts.find(function (p) { return p.id === id; });
        if (!window.confirm('确定删除《' + ((post && post.title) || '这篇文章') + '》？此操作不可恢复。')) return;
        btn.disabled = true;
        DMC.api('/api/posts', { method: 'DELETE', body: { id: id } }).then(function () {
            posts = posts.filter(function (p) { return p.id !== id; });
            renderPosts();
            if (el.postCount) el.postCount.textContent = String(posts.length);
            DMC.toast('文章已删除');
        }).catch(function (err) {
            btn.disabled = false;
            DMC.error(err.message || '删除失败');
        });
    }

    function loadPosts() {
        return DMC.api('/api/posts').then(function (res) {
            posts = res.data || [];
            if (el.postCount) el.postCount.textContent = String(posts.length);
            renderPosts();
        }).catch(function (err) {
            if (el.posts) el.posts.innerHTML = '<div class="empty-state"><strong>加载失败</strong>' + esc(err.message || '') + '</div>';
        });
    }

    function loadCommentCount() {
        DMC.api('/api/comments').then(function (res) {
            var n = (res.data || []).length;
            if (el.commentCount) el.commentCount.textContent = n >= 200 ? '200+' : String(n);
        }).catch(function () { if (el.commentCount) el.commentCount.textContent = '0'; });
    }

    /* ---------------- 修改密码 ---------------- */

    function bindPassword() {
        if (!el.passwordForm) return;
        el.passwordForm.addEventListener('submit', function (e) {
            e.preventDefault();
            var oldPwd = el.oldPassword.value;
            var newPwd = el.newPassword.value;
            var confirm = el.confirmPassword.value;
            if (!oldPwd) { DMC.error('请输入原密码'); el.oldPassword.focus(); return; }
            if (newPwd.length < 8 || newPwd.length > 64) { DMC.error('新密码长度需要 8–64 位'); el.newPassword.focus(); return; }
            if (newPwd !== confirm) { DMC.error('两次输入的新密码不一致'); el.confirmPassword.focus(); return; }
            el.passwordBtn.classList.add('is-loading');
            el.passwordBtn.disabled = true;
            DMC.api('/api/account/password', { method: 'POST', body: { oldPassword: oldPwd, newPassword: newPwd } })
                .then(function () {
                    DMC.toast('密码已更新');
                    el.passwordForm.reset();
                })
                .catch(function (err) {
                    DMC.error(err.message || '修改失败');
                })
                .then(function () {
                    el.passwordBtn.classList.remove('is-loading');
                    el.passwordBtn.disabled = false;
                });
        });
    }

    function bindLogout() {
        if (!el.logout) return;
        el.logout.addEventListener('click', function () {
            if (!window.confirm('确定退出登录？')) return;
            DMC.api('/api/logout').then(function () {
                window.location.replace('/login.html');
            }).catch(function () {
                window.location.replace('/login.html');
            });
        });
    }

    /* ---------------- 启动 ---------------- */

    function init() {
        bindPassword();
        bindLogout();
        loadMe().then(function (me) {
            if (!me) return;
            loadPosts();
            loadCommentCount();
            if (DMC.refreshReveal) DMC.refreshReveal();
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
