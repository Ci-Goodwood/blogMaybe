/* ==========================================================================
   写文章 / 编辑文章
   工具栏插入板块（标题/代码块/图片/表格…）· 实时预览 · 图片粘贴上传 · 草稿自动保存
   ========================================================================== */
(function () {
    'use strict';

    var U = DMC.util;
    var qs = U.qs, qsa = U.qsa, on = U.on, esc = U.esc;

    var params = new URLSearchParams(window.location.search);
    var editId = params.get('id');
    var draftKey = 'dmc-draft-' + (editId || 'new');

    var el = {
        form: qs('#editorForm'),
        title: qs('#postTitle'),
        category: qs('#postCategory'),
        summary: qs('#postSummary'),
        summaryCount: qs('#summaryCount'),
        content: qs('#postContent'),
        contentInfo: qs('#contentInfo'),
        preview: qs('#previewBody'),
        previewState: qs('#previewState'),
        draftState: qs('#draftState'),
        titleLabel: qs('#editorTitle'),
        mode: qs('#editorMode'),
        publish: qs('#publishBtn'),
        clearDraft: qs('#clearDraft'),
        codeLang: qs('#codeLang'),
        imageInput: qs('#imageInput'),
        uploadTip: qs('#uploadTip')
    };

    var EDIT_TEMPLATES = {
        strong: function (sel) { return ['<strong>', '</strong>', sel || '加粗文字']; },
        em: function (sel) { return ['<em>', '</em>', sel || '斜体文字']; },
        inlinecode: function (sel) { return ['<code>', '</code>', sel || 'code']; },
        link: function (sel) { return ['<a href="https://">', '</a>', sel || '链接文字']; },
        h2: function (sel) { return ['\n<h2>', '</h2>\n', sel || '小标题']; },
        h3: function (sel) { return ['\n<h3>', '</h3>\n', sel || '小标题']; },
        p: function (sel) { return ['\n<p>', '</p>\n', sel || '段落文字']; },
        quote: function (sel) { return ['\n<blockquote>', '</blockquote>\n', sel || '引用内容']; },
        hr: function () { return ['\n<hr>\n', '', '']; },
        ul: function (sel) {
            var items = sel ? sel.split('\n').map(function (s) { return '    <li>' + esc(s) + '</li>'; }).join('\n')
                : '    <li>第一项</li>\n    <li>第二项</li>';
            return ['\n<ul>\n', '\n</ul>\n', items];
        },
        ol: function (sel) {
            var items = sel ? sel.split('\n').map(function (s) { return '    <li>' + esc(s) + '</li>'; }).join('\n')
                : '    <li>第一项</li>\n    <li>第二项</li>';
            return ['\n<ol>\n', '\n</ol>\n', items];
        },
        table: function () {
            return ['\n<table>\n  <thead><tr>', '</tr></thead>\n  <tbody>\n    <tr><td>内容</td><td>内容</td></tr>\n  </tbody>\n</table>\n',
                '<th>表头</th><th>表头</th>'];
        },
        code: function (sel) {
            var lang = (el.codeLang && el.codeLang.value) || 'plaintext';
            var body = sel || '// 在这里写代码';
            return ['\n<pre><code class="language-' + lang + '">', '</code></pre>\n', esc(body)];
        }
    };

    /* ---------------- 光标插入 ---------------- */

    function selectionInfo() {
        var ta = el.content;
        return { start: ta.selectionStart, end: ta.selectionEnd, text: ta.value.slice(ta.selectionStart, ta.selectionEnd) };
    }

    function insertAtCursor(text, selectFrom, selectTo) {
        var ta = el.content;
        var s = ta.selectionStart;
        var e = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
        var caret = s + (typeof selectFrom === 'number' ? selectFrom : text.length);
        var caretEnd = s + (typeof selectTo === 'number' ? selectTo : caret - s);
        ta.focus();
        ta.setSelectionRange(caret, caretEnd);
        updatePreview();
        updateCounters();
        scheduleDraft();
    }

    function applyTemplate(kind) {
        var sel = selectionInfo().text;
        if (kind === 'image') { el.imageInput.click(); return; }
        var tpl = EDIT_TEMPLATES[kind];
        if (!tpl) return;
        var parts = tpl(sel);
        var before = parts[0], after = parts[1], inner = parts[2];
        var text = before + inner + after;
        // 选中插入的内容，便于直接替换
        var innerStart = before.length;
        insertAtCursor(text, innerStart, innerStart + inner.length);
    }

    /* ---------------- 预览 ---------------- */

    var previewTimer = null;
    function updatePreview() {
        var html = el.content.value;
        if (!el.preview) return;
        el.preview.innerHTML = html;
        DMC.enhanceCode(el.preview);
        qs('#previewState').textContent = '实时';
    }

    function schedulePreview() {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(updatePreview, 260);
    }

    function updateCounters() {
        var raw = el.content.value || '';
        var textLen = raw.replace(/<[^>]+>/g, '').replace(/\s+/g, '').length;
        var lines = raw ? raw.split('\n').length : 0;
        if (el.contentInfo) el.contentInfo.textContent = textLen + ' 字 · ' + lines + ' 行';
        if (el.summaryCount) {
            var n = (el.summary.value || '').length;
            el.summaryCount.textContent = n + ' / 300';
        }
    }

    /* ---------------- 草稿 ---------------- */

    var draftTimer = null;
    function draftPayload() {
        return {
            editId: editId || null,
            title: el.title.value,
            category: el.category.value,
            summary: el.summary.value,
            content: el.content.value,
            savedAt: Date.now()
        };
    }
    function saveDraftNow() {
        try {
            localStorage.setItem(draftKey, JSON.stringify(draftPayload()));
            var t = new Date();
            if (el.draftState) el.draftState.textContent = '已存 ' + U.pad(t.getHours()) + ':' + U.pad(t.getMinutes());
        } catch (e) { }
    }
    function scheduleDraft() {
        if (el.draftState) el.draftState.textContent = '未保存…';
        clearTimeout(draftTimer);
        draftTimer = setTimeout(saveDraftNow, 700);
    }
    function restoreDraft() {
        var raw = null;
        try { raw = localStorage.getItem(draftKey); } catch (e) { }
        if (!raw) return false;
        var d;
        try { d = JSON.parse(raw); } catch (e) { return false; }
        if (!d) return false;
        if (String(d.editId || '') !== String(editId || '')) return false;
        if (el.title.value || el.content.value) return false; // 已有内容（编辑模式）时不覆盖
        el.title.value = d.title || '';
        el.category.value = d.category || '';
        el.summary.value = d.summary || '';
        el.content.value = d.content || '';
        DMC.toast('已恢复上次未发布的草稿');
        updatePreview();
        updateCounters();
        return true;
    }

    /* ---------------- 图片上传 ---------------- */

    function uploadDataUrl(dataUrl, filename) {
        return DMC.api('/api/upload', {
            method: 'POST',
            body: { filename: filename || 'image.png', dataUrl: dataUrl },
            timeout: 30000
        }).then(function (res) {
            if (!res.url) throw new Error('上传返回异常');
            return res.url;
        });
    }

    function insertImage(url, name) {
        var caption = name ? String(name).replace(/\.[^.]+$/, '') : '';
        var html = '\n<figure><img src="' + url + '" alt="' + esc(caption) + '" loading="lazy">' +
            (caption ? '<figcaption>' + esc(caption) + '</figcaption>' : '') + '</figure>\n';
        insertAtCursor(html);
    }

    function handleFile(file) {
        if (!file || !/^image\//.test(file.type)) {
            DMC.error('只能上传图片文件');
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            DMC.error('图片不能超过 5MB');
            return;
        }
        if (el.uploadTip) el.uploadTip.classList.add('is-on');
        var reader = new FileReader();
        reader.onload = function () {
            uploadDataUrl(reader.result, file.name).then(function (url) {
                insertImage(url, file.name);
                DMC.toast('图片已插入');
            }).catch(function (err) {
                DMC.error(err.message || '图片上传失败');
            }).then(function () {
                el.uploadTip.classList.remove('is-on');
            });
        };
        reader.onerror = function () {
            el.uploadTip.classList.remove('is-on');
            DMC.error('读取图片失败');
        };
        reader.readAsDataURL(file);
    }

    function bindImageInputs() {
        if (el.imageInput) {
            el.imageInput.addEventListener('change', function () {
                if (el.imageInput.files && el.imageInput.files[0]) handleFile(el.imageInput.files[0]);
                el.imageInput.value = '';
            });
        }
        if (el.content) {
            el.content.addEventListener('paste', function (e) {
                var items = (e.clipboardData && e.clipboardData.items) || [];
                for (var i = 0; i < items.length; i++) {
                    if (items[i].type && items[i].type.indexOf('image/') === 0) {
                        e.preventDefault();
                        handleFile(items[i].getAsFile());
                        return;
                    }
                }
            });
            el.content.addEventListener('dragover', function (e) {
                if (e.dataTransfer && Array.prototype.some.call(e.dataTransfer.types || [], function (t) { return t === 'Files'; })) {
                    e.preventDefault();
                    el.content.classList.add('drop-active');
                }
            });
            el.content.addEventListener('dragleave', function () {
                el.content.classList.remove('drop-active');
            });
            el.content.addEventListener('drop', function (e) {
                if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
                e.preventDefault();
                el.content.classList.remove('drop-active');
                handleFile(e.dataTransfer.files[0]);
            });
        }
    }

    /* ---------------- 提交 ---------------- */

    function validate() {
        var title = el.title.value.trim();
        var category = el.category.value;
        var summary = el.summary.value.trim();
        var content = el.content.value.trim();
        if (title.length < 2) { DMC.error('标题至少 2 个字'); el.title.focus(); return null; }
        if (!category) { DMC.error('请选择分类'); el.category.focus(); return null; }
        if (summary.length < 10) { DMC.error('摘要至少 10 个字'); el.summary.focus(); return null; }
        if (summary.length > 300) { DMC.error('摘要最多 300 字'); el.summary.focus(); return null; }
        if (content.length < 20) { DMC.error('正文至少 20 个字符'); el.content.focus(); return null; }
        return { title: title, category: category, summary: summary, content: content };
    }

    function submit() {
        var data = validate();
        if (!data) return;
        if (el.publish) { el.publish.classList.add('is-loading'); el.publish.disabled = true; }
        var request = editId
            ? DMC.api('/api/posts', { method: 'PUT', body: Object.assign({ id: Number(editId) }, data) })
            : DMC.api('/api/posts', { method: 'POST', body: data });
        request.then(function (res) {
            var post = res.post || {};
            try { localStorage.removeItem(draftKey); } catch (e) { }
            DMC.toast(editId ? '文章已更新' : '文章已发布');
            var target = post.id ? ('/article.html?id=' + encodeURIComponent(post.id)) : '/index.html';
            setTimeout(function () { window.location.href = target; }, 700);
        }).catch(function (err) {
            if (err.status === 401) {
                DMC.toast('登录已失效，请重新登录', 'error');
                setTimeout(function () { window.location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search); }, 900);
                return;
            }
            DMC.error(err.message || '发布失败');
            if (el.publish) { el.publish.classList.remove('is-loading'); el.publish.disabled = false; }
        });
    }

    /* ---------------- 初始化 ---------------- */

    function loadForEdit() {
        DMC.api('/api/posts?id=' + encodeURIComponent(editId)).then(function (res) {
            var post = res.data;
            if (!post) throw new Error('文章不存在');
            el.title.value = post.title || '';
            el.category.value = post.category || '';
            el.summary.value = post.summary || '';
            el.content.value = post.content || '';
            el.titleLabel.textContent = '编辑文章';
            el.mode.textContent = '#' + post.id;
            el.publish.querySelector('.btn__label').textContent = '保存修改';
            document.title = '编辑 · ' + (post.title || '文章');
            updatePreview();
            updateCounters();
            restoreDraft();
        }).catch(function (err) {
            DMC.error(err.message || '文章加载失败');
        });
    }

    function bindEvents() {
        qsa('[data-insert]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                applyTemplate(btn.getAttribute('data-insert'));
            });
        });
        on(el.content, 'input', function () {
            updateCounters();
            schedulePreview();
            scheduleDraft();
        });
        on(el.title, 'input', scheduleDraft);
        on(el.category, 'change', scheduleDraft);
        on(el.summary, 'input', function () {
            updateCounters();
            scheduleDraft();
        });
        on(el.form, 'submit', function (e) { e.preventDefault(); submit(); });
        on(el.clearDraft, 'click', function () {
            try { localStorage.removeItem(draftKey); } catch (e) { }
            el.title.value = '';
            el.summary.value = '';
            el.content.value = '';
            el.category.value = '';
            updatePreview();
            updateCounters();
            DMC.toast('草稿已清空');
        });
        on(window, 'keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                submit();
            }
        });
        window.addEventListener('beforeunload', function (e) {
            if (el.content.value.trim() && !el.form.dataset.saved) {
                // 仅提示一次，不阻塞
                return;
            }
        });
    }

    function guard() {
        return DMC.me().then(function (me) {
            if (!me || !me.loggedIn) {
                window.location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search));
                return false;
            }
            if (editId) loadForEdit();
            else restoreDraft();
            if (DMC.refreshReveal) DMC.refreshReveal();
            return true;
        });
    }

    function init() {
        bindEvents();
        bindImageInputs();
        updateCounters();
        guard().then(function (ok) {
            if (ok && !editId) updatePreview();
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
