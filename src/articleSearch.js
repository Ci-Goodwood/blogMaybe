'use strict';

/**
 * 文章搜索（保留原有二叉搜索树实现）。
 *
 * - 按文章 id 构建二叉搜索树
 * - 中序遍历 + 关键词包含匹配：标题 / 摘要 / 分类 / 正文（大小写不敏感）
 * - 空关键词返回全部文章（按日期倒序）
 * - 数据路径统一由 config 提供，测试时可用环境变量指向临时文件
 */

const config = require('./config');
const { readJsonArray } = require('./store');
const { normalizePost, sortPosts } = require('./posts');

// 二叉树节点结构
class ArticleNode {
    constructor(article) {
        this.id = article.id;
        this.data = article;
        this.left = null;
        this.right = null;
    }
}

// 二叉搜索树（按文章 id 排序，附带关键词遍历搜索）
class ArticleBST {
    constructor() {
        this.root = null;
    }

    insert(article) {
        const newNode = new ArticleNode(article);
        if (!this.root) {
            this.root = newNode;
            return;
        }
        let cur = this.root;
        while (true) {
            if (newNode.id < cur.id) {
                if (!cur.left) {
                    cur.left = newNode;
                    break;
                }
                cur = cur.left;
            } else {
                if (!cur.right) {
                    cur.right = newNode;
                    break;
                }
                cur = cur.right;
            }
        }
    }

    inOrder(node, list) {
        if (!node) return;
        this.inOrder(node.left, list);
        list.push(node.data);
        this.inOrder(node.right, list);
    }

    searchByKeyword(keyword) {
        const result = [];
        if (!this.root) return result;
        const kw = keyword.trim().toLowerCase();
        if (!kw) {
            this.inOrder(this.root, result);
            return result;
        }
        const traverse = (node) => {
            if (!node) return;
            const data = node.data;
            const title = String(data.title || '').toLowerCase();
            const summary = String(data.summary || '').toLowerCase();
            const category = String(data.category || '').toLowerCase();
            const content = String(data.content || '').toLowerCase();
            if (title.includes(kw)
                || summary.includes(kw)
                || category.includes(kw)
                || content.includes(kw)) {
                result.push(data);
            }
            traverse(node.left);
            traverse(node.right);
        };
        traverse(this.root);
        return result;
    }

    clear() {
        this.root = null;
    }
}

// 单例二叉树实例
const bst = new ArticleBST();

/** 重新加载文章并构建二叉树 */
function loadArticleTree() {
    bst.clear();
    const posts = readJsonArray(config.POSTS_FILE);
    posts.forEach((item) => bst.insert(item));
    return posts;
}

/**
 * 对外搜索接口。
 * @param {string} keyword 关键词（空则返回全部）
 * @returns {Array<object>} 归一化后的文章数组
 */
function searchArticle(keyword) {
    loadArticleTree();
    const keywordText = keyword == null ? '' : String(keyword);
    const matched = bst.searchByKeyword(keywordText);
    return sortPosts(matched.map(normalizePost));
}

module.exports = {
    searchArticle,
    ArticleBST,
};
