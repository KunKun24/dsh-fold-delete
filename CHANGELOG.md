# Changelog

## 1.5.1 — 2026-12-17

### 适配

- **适配 DSH 0.3.0**：删除会话时先通过 `workspaceRegistry.detachSession` 把它从工作区拆下并取消归档/固定，再删目录；live 会话改用 `sessions.get(id)` / `liveEntryFor` 查找，投影缓存改为延迟补删（宿主异步写回），避免 0.3.0 上删完又冒出来。

### 修复

- 本地版本号常量仍是 1.4.0，导致 1.5.0 安装后仍提示「v1.5.0 可用」。

## 1.5.0 — 2026-12-08

### 新增

- **按对话长度自动定条数**：设置页新增开关。开启后短对话（<60 条）全部显示，长对话按 30 / 60 / 100 条分档保留；关掉则沿用原来的固定条数。「展开一批 / 收起」文案会跟着当前档位走。

## 1.4.0 — 2026-12-08

### 新增

- **批量清理**：设置页新增「批量清理」，扫描本机上超过 N 天没有动过的会话（默认 30 天），先列出数量与体积，再二次确认一次性删除；正在运行的会话不会被选中。宿主导航新增 `POST /api/fold-delete/purge`（`dryRun` 预扫描、`confirm` 二次确认），复用单条删除的 detach / 目录删除 / 投影缓存清理逻辑。

## 1.3.0 — 2026-12-04

### 新增

- **跳到最新**：折叠提示条旁边多一个按钮，直接滚到对话末尾并把焦点还给输入框。
- **更新提示**：打开设置面板时比对 GitHub 最新 Release，有新版本显示 `vX.Y.Z 可用`（失败静默）。

## 1.2.2 — 2026-11-27

### 兼容

- **兼容范围明确为 DSH 0.2.0-rc.2 → 0.2.3**：`engines.dsh` 写 `>=0.2.0-rc.2`；不带 fetch 桥的宿主直接跳过删除接口，折叠与菜单功能照常工作。

## Unreleased

- 文档：统一 README 模板（中英双语、assets/demo.gif 演示、功能 / 安装 / 配置 / 限制 / 隐私 / 版本作者）。

## 1.2.1 — 2026-11-24

行内删除按钮的 hover 样式与官方图标按钮统一。

### 修复

- 悬停时不再变成红色图标 + 红色底（与侧边栏官方的收纳 / 图钉按钮不一致，显得突兀）；
  现在和官方 `Rows.module.css .iconButton` 完全一致：hover 只做 `--dsw-alias-label-tertiary`
  → `--dsw-alias-label-primary` 的文字色过渡，无背景色
- 补齐官方同款 `focus-visible` 内缩焦点环（`outline-offset: -2px`）与 `box-sizing: border-box`

## 1.2.0 — 2026-11-24

适配 DSH 0.2.3 的新侧边栏，并修掉「删了刷新又回来」。

### 新增

- 会话行 hover 时行尾出现「删除会话」图标按钮，注册到
  `sidebar.workspaces.session.row.action`（0.2.3+ 的侧边栏没有 ⋮ 菜单了）
- `engines.dsh: >=0.2.0`，让插件管理器用版本范围而不是 peer 规则判断兼容性

### 修复

- **删除后刷新会话又回来**：旧实现只删磁盘文件，会话仍留在 host 的内存 store 里，
  而会话列表优先列 live 会话。现在先 detach（移出 store 并派发 `session/disposed`，
  官方 session-controller 会广播 `api-session/removed`），再删磁盘
- 删除前先取消正在运行的 agent 并 flush，避免删除过程中又有事件写盘
- 持久化 writer 是异步关闭的：删目录前等文件安静下来，writer 若是把尾部写回来再补删一次
- `workspace.json` 的清理只遍历了一层，`tables.workspaces` 下的 `sessionIds` 从来没被清过
- 删除后顺手清掉被清空的父级目录（工作区 slug 目录不再残留空壳）

### 改进

- 弹窗、行内按钮、设置面板改用 DSH 主题 token（`--dsw-alias-bg-layer-2`、
  `--dsw-alias-label-*`、`--dsw-alias-border-l`、`--dsw-alias-bg-mask-1`、
  `--dsw-mask-blur`、`--dsw-elevation-prominent`、`--dsw-radius-*`），
  跟随浅色 / 深色 / 跟随系统，不再按背景亮度猜两套写死的色板
- 之前写错的 token 名（`--dsw-alias-text-secondary`、`--dsw-alias-border-secondary`）
  改成真实存在的 `--dsw-alias-label-secondary`、`--dsw-alias-border-l`
- 插槽注册失败不再影响其它插槽（旧版本 DSH 上缺少 `session.row.action` 也能正常加载）

### 兼容

- 删除入口两套并存：0.2.3+ 用行内按钮，0.2.0–0.2.2 仍走右键菜单，缺失的插槽会被跳过

## 1.1.0 — 2026-11-12

- 设置页底部增加「觉得好用点个 Star」入口

## 1.0.0 — 2026-11-11

- 首个开源版本：折叠较早消息（默认 20 条，5–200）、彻底删除会话、二次确认弹窗
