# Pirten Orchestrator

跨平台（Windows / Linux）独立桌面端多 Agent CLI 编排工具，专为 **Pirten Developer Program** 的 100 轮 / 250K 输入 Token 上限与多账号并发场景设计。

## 核心能力

- **独立调度 Agent（Supervisor）**：接入你自己的 OpenAI 兼容或 Anthropic API，将总开发目标自动拆解为职责互不重叠的子任务。
- **多账号池与通过率优先调度**：支持添加多个 Pirten 账号，按通过率与并发上限分配槽位；遇 HTTP 429 自动指数退避，遇日额度上限自动冷却至次日北京时间 00:00（UTC+8）并切换账号。
- **自动 78–80 轮 / 185K Token Handoff**：实时解析官方 `codex exec --json` 事件流，等待当前工具调用全部完成后自动写入 5 段式 `HANDOFF.md`（内置密钥泄露扫描拦截），并在新会话无缝续跑。
- **Git Worktree + 凭据隔离**：每个子任务独立分支与 Worktree、独立 `CODEX_HOME`、严格环境变量白名单，确保调度 Agent API Key 绝不透传给 Worker CLI。Linux 端还提供可选 `bwrap` 沙箱开关。
- **人工介入友好**：支持查看实时会话时间线、发送追加指令、一键在外部终端接管 Codex 会话、审查 Diff 并安全合并分支。

## 交流群

欢迎加入 QQ 群交流使用问题与反馈。**群号：1142015009**（也可扫码加入）：

<img src="assets/qq-group.jpg" alt="Pirten Orchestrator QQ 交流群二维码" width="280">

> 二维码如果失效，请直接搜索群号 1142015009，或在 [Issues](../../issues) 留言。

## 下载安装

前往 [Releases](../../releases) 下载对应平台的安装包：

| 平台 | 文件 |
|---|---|
| Windows | `*-win-x64.exe`（安装版 / 便携版）、`*.zip` |
| Linux 通用 | `*.AppImage`、`*.tar.gz` |
| Debian / Ubuntu | `*.deb` |
| Fedora / RHEL / openSUSE | `*.rpm` |

## 软件更新

软件启动时会自动检查 GitHub Releases，有新版本会弹出提示；也可以在「环境与设置」顶部点「检查更新」，再点「下载新版本」跳转下载。

## 前置条件

1. Git
2. 官方 **Codex CLI**（`npm install -g @openai/codex`，或在应用内一键安装 / 指定路径）

## 源码说明

本仓库公开 UI、CLI 适配器、Git Worktree 管理、密钥隔离等通用部分。
核心调度逻辑（`orchestrator/`、`supervisor/`、`pirten/`、`dsh/`、`mcp/` 及规则文件）仅以编译后的安装包形式发布，因此本仓库无法直接完整构建。

## 发布新版本（维护者）

一条命令完成：构建全部安装包 → 提交并推送代码 → 创建 GitHub Release → 上传安装包与校验文件。

```bash
scripts/release.sh 0.1.2-beta.1 --notes "更新说明"   # 改版本号并发布（带 -beta 自动标为预发布）
scripts/release.sh --skip-build                 # 不重新构建，只重传 dist/ 里的包
scripts/release.sh --help                       # 全部选项（--no-push、--draft 等）
```

版本号使用 semver，如 `0.1.1-beta.1`（不能含下划线）。软件内的「检查更新」读取本仓库 Releases 里最新的一条（含预发布），所以**仓库必须是 Public 才能检测到更新**。

前置条件：`node`、`pnpm`、`git`、`podman`（Windows 安装版 / 便携版与 rpm 需在 Wine 容器里构建，首次会拉取镜像），以及已登录的 GitHub 凭据（`~/.git-credentials` 或环境变量 `GITHUB_TOKEN`）。

注意：
- 受保护的核心目录由 `.gitignore` 排除，`git add -A` 不会把它们提交上去；新增需要保密的文件请先加进 `.gitignore`。
- 同一版本号重复发布会删除并重建该 Release。
- 目前只构建 x64；Windows 包未签名。
- 仓库为私有时 Release 也是私有；公开请在 GitHub 的 Settings 中改为 Public。

## 许可

© wzj1122，保留所有权利。安装包可免费使用，未经许可不得反编译、修改后再分发。详见 [LICENSE](LICENSE)。

## 合规与隐私提示

Pirten 平台会在经授权和脱敏处理后留存你的编程会话用于模型训练与评测。**请勿将公司私有代码、生产密钥、真实 API Key、个人隐私数据提交到通过 Pirten 运行的工作区中。**
