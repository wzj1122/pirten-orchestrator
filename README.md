# Pirten Orchestrator

**Pirten Orchestrator** 是一款面向 **Windows 与 Linux** 的独立桌面端多 Agent CLI 编排工具，专为 **Pirten Developer Program** 的 **100 轮 / 250K 输入 Token 上限** 与多账号并发场景设计。

你可以在一个深色桌面工作台里接入自己的调度模型与多个 Pirten 账号，只需要描述开发目标，软件就会自动拆解子任务、并发调度官方编程 CLI 在隔离的 Git Worktree 中执行，并在会话接近上限时自动生成并校验 `HANDOFF.md`、在新会话无缝续跑。

---

## 核心特性

- **原生 DSH 多 Agent 工作台**
  - 内置独立隔离的 DSH SDK 运行环境，不触碰日常 `~/.dsh`。
  - 实时展示对话、思考过程、工具调用、子任务监控，以及完整的 **上下文注入与状态事件**（`AGENTS.md`、运行环境与权限、工作目录、时间上下文、技能目录/调用、会话引用、自动压缩摘要、模型重试、斜杠命令、Token 上限提示等）。
  - 支持 `/compact`、`/plan`、`/goal` 原生斜杠命令与空闲时自动唤醒验收。
- **多编程 CLI 并发与自动协议匹配**
  - 支持 **Codex CLI**、**Claude Code**、**OpenCode**、**Gemini CLI**。
  - 在「可用模型」页实时同步 Pirten 可用模型状态、输出速度与首字延迟，支持统一配置 **默认思考强度**（`low` / `medium` / `high` / `xhigh` / `persistent`）。
- **多账号池与容错冷却**
  - 按通过率与并发上限分配槽位。
  - 遇 HTTP 429 自动指数退避；遇每日额度上限自动冷却至次日北京时间 00:00（UTC+8）并切换其他可用账号。
- **自动 78 轮 / 185K Token 交接续跑（Handoff）**
  - 实时追踪单会话轮数与输入 Token；到达阈值且工具调用全部完成后，自动写入 5 段式 `HANDOFF.md`（内置密钥泄露扫描拦截），并在全新会话中无缝继续开发，保障单会话 ≥ 2 轮用户输入。
- **严格的隔离与安全护栏**
  - 每个子任务拥有独立 Git 分支与 Worktree、独立 CLI Home 目录与严格环境变量白名单，调度模型 API Key 绝不透传给 Worker CLI。
  - Linux 端额外提供可选 `bwrap` 沙箱开关；Windows 端采用直接解析 npm `.cmd` shim 启动 Node 的方式，规避含空格路径、特殊字符参数与无后缀 shim 陷阱。
- **开箱即用与环境管理**
  - 内置新手引导，支持自动测速镜像源、一键安装/更新 DSH 及各大编程 CLI，每张 CLI 卡片实时显示远端最新版本与最近延时。

---

## 下载与安装

前往 [Releases](../../releases) 下载对应平台的最新安装包：

| 平台 | 文件 | 说明 |
|---|---|---|
| Windows x64 | `*-win-x64-Setup.exe` | 安装版（推荐，支持后续增量更新） |
| Windows x64 | `*-win-x64-portable.exe` | 便携单文件版，免安装 |
| Linux x64 | `*.AppImage` | 通用免安装（需赋予执行权限，支持后续增量更新） |
| Debian / Ubuntu | `*.deb` | `sudo apt install ./Pirten-*.deb` |
| Fedora / RHEL / openSUSE | `*.rpm` | `sudo dnf install ./Pirten-*.rpm` |

### 校验安装包（可选）

每个 Release 都附带 `SHA256SUMS.txt`：

```bash
# Linux
sha256sum -c SHA256SUMS.txt --ignore-missing
```

```powershell
# Windows (PowerShell)
Get-FileHash .\Pirten-Orchestrator-*-win-x64-Setup.exe -Algorithm SHA256
```

### 平台提示

- **Windows**：当前安装包未购买商业代码签名证书，首次运行可能弹出 SmartScreen 提示，点击「更多信息 → 仍要运行」即可。
- **Linux AppImage**：下载后先执行 `chmod +x Pirten-Orchestrator-*.AppImage`，再双击或命令行启动。

---

## 快速上手

1. **前置条件**：本机安装 **Git**；官方编程 CLI（Codex / Claude Code / OpenCode / Gemini CLI）和 DSH 均可直接在软件内一键安装。
2. **首次启动引导**：
   - 自动检测或安装 Node.js / DSH / 所选编程 CLI。
   - 配置主调度模型 API（OpenAI 兼容 / Anthropic 协议，或自动接入本机 Magpie）。
   - 登录或导入 Pirten 账号，同步 API Key、通过率与并发上限。
3. **选择模型与思考强度**：在「可用模型」页查看实时状态，选择默认子 Agent 模型与 **默认思考强度**。
4. **开始编排**：在「工作台」描述目标项目路径与需求，主调度会自动拆解并并发派发子任务；完成后可审查 Diff、发送追加指令或在外部终端接管会话。

---

## 全局日志与问题反馈（提 Issue）

软件内置**全局脱敏日志**，自动记录启动信息（版本号、系统、Electron/Node 版本）、未捕获异常、`console.warn/error`、DSH 运行状态与渲染进程崩溃信息。写入前会自动脱敏常见的 API Key、Bearer Token、GitHub Token 与 JSON 凭据字段。单文件上限 **5 MB**，超过后自动轮转为 `app.log.1`。

### 日志位置

- **一键打开**：在软件内进入 **「环境与设置」** → 顶部 **「软件更新」** 卡片 → 点击 **「打开日志目录」**。
- **Windows 默认路径**：
  ```text
  %APPDATA%\Pirten Orchestrator\logs\app.log
  ```
- **Linux 默认路径**：
  ```text
  ~/.config/Pirten Orchestrator/logs/app.log
  ```
  （若通过 `scripts/launch-linux.sh` 从源码启动，额外启动日志位于 `~/.config/pirten-orchestrator/launch.log`。）

### 提 Issue 时建议附上

1. 操作系统与软件版本号（标题栏右上/左侧徽章可见）。
2. 复现步骤与截图。
3. 脱敏后的 `app.log`（如涉及历史异常，可一并附上 `app.log.1`）。
4. **Windows 用户**可在 PowerShell 运行仓库中的独立自检脚本，并将输出结果一并贴到 Issue 中：
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\test-windows.ps1
   ```

---

## 软件更新

软件启动时会自动检查 GitHub Releases，有新版本会弹出通知；也可以随时在「环境与设置」顶部点击 **「检查更新」**。

- **增量更新（推荐）**：Windows 安装版（`Setup.exe`）与 Linux `AppImage` 内置 `electron-updater` + `.blockmap` 差分更新。首次下载完整包后，后续版本通常只需下载 **几 MB 的差分块**，下载完点击 **「重启并安装更新」** 即可。
- **便携版 / deb / rpm / 源码运行**：在卡片中点击「下载新版本」跳转浏览器下载最新安装包。

---

## 交流群

欢迎加入 QQ 群交流使用问题与反馈。**群号：1142015009**（也可扫码加入）：

<img src="assets/qq-group.jpg" alt="Pirten Orchestrator QQ 交流群二维码" width="280">

> 二维码如果失效，请直接搜索群号 1142015009，或在 [Issues](../../issues) 留言。

---

## 源码说明

本仓库公开 UI、CLI 适配器、Git Worktree 管理、跨平台进程启动工具、全局日志与密钥隔离等通用部分。
核心调度逻辑（`orchestrator/`、`supervisor/`、`pirten/`、`dsh/`、`mcp/` 及规则文件）仅以编译后的安装包形式发布，因此本仓库无法直接完整构建。

---

## 许可

© wzj1122，保留所有权利。安装包可免费使用，未经许可不得反编译、修改后再分发。详见 [LICENSE](LICENSE)。

---

## 合规与隐私提示

Pirten 平台会在经授权和脱敏处理后留存你的编程会话用于模型训练与评测。**请勿将公司私有代码、生产密钥、真实 API Key、个人隐私数据提交到通过 Pirten 运行的工作区中。**
