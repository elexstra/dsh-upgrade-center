# AGENTS.md

本仓库是 DeepSeek Harness（DSH）插件管理器的「升级」选项卡：Host 半部 + Web 客户端。功能、接口与安装方式见 [README.md](README.md)，对外可见的变化记在 [CHANGELOG.md](CHANGELOG.md)。

## 目录

- `lib/index.js`：Host 半部，上游扫描、更新流水线与 `/api/upgrade-center` 接口。
- `lib/client.js`：Web 客户端界面（模块加载器入口）。
- `lib/updater.js`、`lib/tarball.js`、`lib/semver.js`、`lib/store.js`、`lib/json.js`、`lib/idle.js`：更新流程的各个模块。
- `verify.mjs`：离线自检（只在系统临时目录写文件）。
- `scripts/check-public-safety.mjs`：推前公开安全扫描。

## 交付流程（代码与文档改动一律照做）

1. **特性分支施工**：所有修改都在特性分支提交（`fix/<slug>`、`feat/<slug>`、`chore/<slug>` 等，从最新 `origin/main` 切出），**禁止直接向 `main` 推送**。
2. **推前脱敏扫描**：提 PR 前运行公开安全扫描，必须零命中：
   ```sh
   node scripts/check-public-safety.mjs --git --range origin/main..HEAD
   ```
   扫描覆盖工作树、提交历史与本次 diff。命中就停下排查，不要通过修改词表绕开。
3. **检索并关联 Issue 与讨论**：提 PR 前检索本仓库已有的 Issue、Discussion 和相关 PR（含已关闭条目）。存在相关条目时，在 PR 正文的 `## Related` 下逐条贴完整链接与一句关系说明；确认没有时，在正文写明已检索的检索词与「无相关 Issue/讨论」。
4. **前后验证证据**：PR 必须附改前/改后的对比（复现输出或基线结果）以及 `node verify.mjs` 的完整通过结果；没有验证证据不提交。
5. **合并与同步**：复核或 CI 通过后自动 squash 合并并删除分支；合并后本地 `main` 对齐 `origin/main`：
   ```sh
   git fetch origin
   git switch main
   git merge --ff-only origin/main
   ```
6. **不发版**：不改 `package.json` 的 `version`，不打 tag；除非任务明确要求。

## 提交约定

- 一个独立、可验证的改动一次提交，不把不相关的改动混在一起。
- 提交说明用 Conventional Commits：`<type>(<scope>): <中文说明>`。
- 只提交本仓库需要的文件；不要提交 `node_modules/`、日志、`*.tgz` 或本机配置。
- 改 HTTP 接口、配置或磁盘布局时，同一次提交里更新 [README.md](README.md) 与 [CHANGELOG.md](CHANGELOG.md)；CHANGELOG 只记对外可见的变化，最新的在上，每条以 新增 / 变更 / 修复 / 移除 开头。
