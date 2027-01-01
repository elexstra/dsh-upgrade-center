# dsh-upgrade-center

DeepSeek Harness（DSH）插件管理器的「升级」选项卡：集中展示可更新插件，并在会话空闲时自动完成下载、校验、备份、热替换与健康检查，失败自动回滚。

## 能力

- **跨版本自动更新（含大版本）**：为插件开启自动更新后，只要通过剩余安全检查，minor / patch 与跨主版本号的升级都会在全会话空闲窗口内自动执行；跨大版本不再要求手动确认，也不会在一键更新里被跳过。
- **自动更新的安全闸门**：自动更新只对通过以下检查的插件生效——上游包未私有化、目标版本满足 `engines.node` 与 `engines.dsh`、目录中没有 `LOCAL-PATCH.md`、该版本此前没有更新失败并回滚的记录、非 Git 来源；`link:` / `file:` 本地插件若新版本的 `dependencies` 有变化仍要求手动处理。插件列表用「跨大版本」标签提示主版本跨度。由 DSH 安装提供的包（即使 profile 里也声明了同名依赖）按运行时实际解析到的安装副本显示版本，标为「随宿主更新」，不参与这里的自动/手动升级。registry 来源的升级经由 DSH 插件管理器的 updateBundle 完成；自动更新失败会记入最近更新记录，并在一个检查周期内不再重试。
- **L2 更新流水线**：下载 npm tarball → 校验 `dist.integrity`（或 `shasum`）→ 完整备份旧版 → 原子替换 → 等待 HMR 重载 → 健康检查（fiber / 重载证据）→ 失败时自动回滚并记入失败版本。
- **手动与一键更新**：可逐个点击「更新」或「一键更新」；含本地补丁、依赖变更或历史失败等需确认项仍会弹窗说明。支持从最近备份一键回滚。
- **前端刷新提醒**：更新后若检测到客户端脚本（`client.js`）变化，顶部自动显示刷新提示。

## 安装（作为 DSH 插件）

1. 将本目录放到本地任意位置，例如 `bundles/dsh-upgrade-center`。
2. 在该 DSH profile 的 `package.json` 的 `dependencies` 中加入 `"dsh-upgrade-center": "link:<本目录路径>"`（或 `file:`），并把 `dsh-upgrade-center` 加入 `dsh.profile.bundles`。
3. 重新加载 profile；插件管理页会出现「升级」选项卡。

`package.json` 保留 `"private": true`，避免误发布到 npm；插件自身不依赖任何第三方运行时包。

## HTTP 接口

Host 在 `webServer` 上注册前缀 `/api/upgrade-center`：

- `GET /api/upgrade-center`（`?refresh=1` 强制重扫）
- `GET /api/upgrade-center/icon?name=<pkg>`
- `POST /api/upgrade-center/policy`（`{ name, autoUpdate }`）
- `POST /api/upgrade-center/update`（`{ name, force }`）
- `POST /api/upgrade-center/update-all`（`{ names? }`）
- `POST /api/upgrade-center/rollback`（`{ name }`）
- `POST /api/upgrade-center/clear-failed`（`{ name, version? }`）
- `POST /api/upgrade-center/dismiss-refresh`

## 持久化路径

所有缓存、备份、策略与状态统一存储在 `~/.dsh/upgrade-center/`（`config.json`、`state.json`、`cache/`、`backups/`），不在工作区 `bundles/` 下建任何临时目录或符号链接。

## 验证

```sh
node verify.mjs
```

## 贡献

提交前阅读 [AGENTS.md](AGENTS.md)：分支、验证、关联 Issue/讨论与 PR 约定都以该文件为准。

## Public safety scan

Before pushing, run [`scripts/check-public-safety.mjs`](scripts/check-public-safety.mjs):

```bash
node scripts/check-public-safety.mjs --root .                    # working tree
node scripts/check-public-safety.mjs --root . --git              # working tree + all history objects and commit messages
node scripts/check-public-safety.mjs --range origin/main..HEAD   # history + the diff you are about to push
```

The scan covers the working tree only by default. `--git` adds every reachable git object and commit message; `--range <range>` implies `--git` and also scans the added lines of that diff. Every mode fails closed on accidental private data, local paths, credentials, and runtime artifacts. Push only when the scan reports zero hits.

## 许可

[MITNC-1.0 (MIT + NO CLAUDE License)](LICENSE)
