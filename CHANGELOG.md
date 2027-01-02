# 更新日志

## 未发版

- 修复：升级中心自身被 `dsh-hmr` 热重载后，后台定时检查器会继承 HMR 事务的 `AsyncLocalStorage` 上下文，导致 `registry` 插件调用 `pluginManager.updateBundle` 时报 `HMR transactions cannot be nested` 并把目标版本永久写入 `failedVersions` 黑名单。现在定时器注册与 `updateBundle` 调用都会脱离 `hmr.executing` 上下文，且瞬态 HMR 锁嵌套错误不再写入永久失败黑名单。
- 修复：registry 来源的插件此前永远无法更新。升级中心调用的是不存在的 `pluginManager.updatePackage`，现在改为 DSH 插件管理器实际提供的 `updateBundle(name, version)`；`pluginManager` 不可用或调用抛错时也会写入最近更新记录，不再静默失败。
- 变更：扫描按 DSH 运行时的「安装副本优先」解析包目录；由安装提供的包（如 `@deepseek-ai/dsh-experimental-forge-github`、`@deepseek-ai/dsh-experimental-subagent-oar`）以安装副本版本显示并标为「随宿主更新」，不再算作可升级项，也不显示更新/回滚/自动更新开关。
- 修复：自动更新失败后在 `autoCheckIntervalMs` 内不再重复尝试，并记录失败日志。
- 新增：`verify.mjs` 覆盖 registry 更新走 `updateBundle`、失败落账、安装优先扫描与失败冷却。

## 0.3.1 — 2026-12-20

- 修复：大体积插件（如 56 MB 的开机套件）手动更新必然失败。下载超时原来是从请求开始算的 30 秒整体上限，改为空闲超时（收到数据就重新计时）并加 10 分钟总预算，慢网也能下完，真正卡死仍会中止。
- 修复：声明了旧 `engines.dsh` 范围的插件（如 dsh-free-search 的 `>=0.2.1-rc.2 <0.4.0-0`）连「备份并更新」也过不去。现在手动强制更新可以越过这条声明，自动更新仍然拒绝；确认框里会列出不兼容原因。
- 新增：仓库协作约定 `AGENTS.md` 与推前公开安全扫描 `scripts/check-public-safety.mjs`；README 补充贡献与推送前检查说明。

## 0.3.0 — 2026-12-20

- 新增：开启自动更新的插件现在可以跨大版本自动升级。跨主版本号不再阻断自动更新，也不再要求手动确认；与普通版本一样在会话空闲时执行，并沿用完整性校验、完整备份、原子替换、HMR 健康检查与失败自动回滚。
- 变更：升级列表用「跨大版本」标签提示主版本跨度；一键更新不再跳过大版本插件。
- 保留：含 `LOCAL-PATCH.md`、非 registry 来源的依赖变更、引擎不兼容、历史失败版本、Git 来源与私有包仍不会自动更新。

## 0.2.0

- 升级选项卡：汇总可更新插件，支持空闲时 L2 自动更新、一键更新、健康检查、失败自动回滚与最近备份回滚。
