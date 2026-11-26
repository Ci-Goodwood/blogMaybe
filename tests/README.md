# 后端测试

## 运行

```bash
node --test tests
```

等价的、在受限沙箱内可用的命令（见下文）：

```bash
node --test --test-isolation=none "tests/*.test.js"
# 或直接单文件运行
node tests/api.test.js
```

## 测试内容（tests/api.test.js）

- 使用 `os.tmpdir()` 下的临时目录复制 posts.json / user.json，**不会污染真实数据**；
- `app.listen(0)` 随机端口，跑完自动清理临时目录；
- 覆盖：认证（登录成功/失败/5 次失败限速）、`/api/me` 未登录与已登录、
  文章 CRUD 权限（未登录 401）、文章校验与 HTML 净化（script/on*/javascript:）、
  留言创建/列表不含 ip/蜜罐丢弃/3 条限速/删除、图片上传（非图片 400、PNG 成功）、
  改密码（旧密码错 403、成功后旧密码失效）、未匹配 `/api/*` 返回 JSON 404。

## 环境变量

测试通过以下环境变量把数据写到临时目录（由测试文件自行设置）：

`BLOG_DATA_DIR`、`BLOG_POSTS_FILE`、`BLOG_COMMENTS_FILE`、`BLOG_UPLOADS_DIR`、
`BLOG_SESSIONS_DIR`、`BLOG_USER_FILE`、`BLOG_LOG_DIR`、`SESSION_SECRET`。

## 已知环境限制

在 DeepSeek Harness 的 Windows 沙箱里直接执行 `node --test tests` 会报
`spawn EPERM`：Node 测试运行器默认用「管道 stdio」为每个测试文件 spawn 子进程，
而沙箱禁止管道。这不是测试失败，改用上面的 `--test-isolation=none` 命令即可
（测试全部在进程内运行，32/32 通过）。在普通终端 / CI 中 `node --test tests` 正常。
