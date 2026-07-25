# codex-workflow-kit

一组可独立安装的 Codex hooks 与 skills，只收纳能够规范开发流程、提高重复工作效率，且可跨项目迁移的模块。

v0.1 只包含 `hook:goal-bark`：当 Codex Goal 真正进入 `complete` 或 `blocked` 终态时，通过 Bark 官方服务发送低噪音通知。普通对话结束、审批请求、暂停、恢复和 subagent 完成都不会通知。

## 要求

- macOS 或 Linux
- Node.js 22+（只用于运行安装器）
- [uv](https://docs.astral.sh/uv/getting-started/installation/)（用于稳定运行 hook）
- 已启用 [hooks](https://learn.chatgpt.com/docs/hooks) 与 goals 的 Codex
- [Bark 官方](https://github.com/Finb/Bark/blob/master/docs/en-us/tutorial.md)推送 URL，格式为 `https://api.day.app/<device-key>`

安装器不会自动安装 uv。它会记录当前 `uv` 的绝对路径，并以 `uv run --no-project` 运行仅依赖 Python 标准库的 hook，因此不依赖 fnm 的 Node 会话，也不会读取目标项目的 Python 环境。

## 安装

当前版本不发布到 npm。正式分享时应使用语义化版本 tag：

```bash
npx github:<owner>/codex-workflow-kit#v0.1.0 install hook:goal-bark
```

默认安装到当前项目。也可以安装全部模块（v0.1 等同于安装 goal-bark）：

```bash
npx github:<owner>/codex-workflow-kit#v0.1.0 install --all
```

只有显式指定时才安装到用户级：

```bash
npx github:<owner>/codex-workflow-kit#v0.1.0 install hook:goal-bark --global
```

首次安装会在交互式终端中隐藏读取 Bark URL。项目级安装默认把精确路径写入 `.git/info/exclude`，不会修改仓库的 `.gitignore`，也不会让安装产物出现在提交中。

如果相关 `.codex` 文件已经被 Git 跟踪，安装器会询问是否把该模块作为团队共享配置安装。拒绝后安装会停止，不会自动切换作用域。Bark 凭证、安装状态和日志始终保存在用户目录，不进入项目。

安装完成后：

1. 重启 Codex。
2. 在 Codex 中运行 `/hooks`，审查并信任新 hook。
3. 如需主动验证，运行 `doctor --send-test`。

安装器不会绕过 Codex 的 hook 信任，也不会在安装时发送测试通知。

## 命令

```text
codex-workflow-kit install hook:goal-bark [--global]
codex-workflow-kit install skill:<name> [--global]  # 有真实 skill 后可用
codex-workflow-kit install --all [--global]
codex-workflow-kit uninstall hook:goal-bark [--global]
codex-workflow-kit list
codex-workflow-kit doctor [--send-test]
```

重复执行 `install` 即升级。升级和卸载前会校验脚本哈希及完整 hook 条目；如果检测到用户改动，操作会停止并列出冲突，不提供 `--force`。

同一模块不能同时安装到全局和项目级。需要切换时，先从原作用域显式卸载，再重新安装。一个模块可以分别安装到多个项目。

## 通知与隐私

默认通知只包含：

- 当前工作目录的最后一级目录名
- `Goal 已完成` 或 `Goal 需要你介入`

不会发送 Goal 内容、assistant 回复、错误详情或绝对路径。`hook:goal-bark` 只访问 Bark 官方 `https://api.day.app/push`，请求超时为 3 秒，不重试。任何通知错误只写入用户级私有日志，hook 始终 fail-open，不会改变 Codex 的执行结果。

## 文件位置

默认 `CODEX_HOME=~/.codex`：

```text
项目级
  <repo>/.codex/hooks.json
  <repo>/.codex/codex-workflow-kit/goal_bark.py

用户级
  ~/.codex/hooks.json
  ~/.codex/codex-workflow-kit/goal_bark.py

始终为用户私有
  ~/.codex/codex-workflow-kit/config.json
  ~/.codex/codex-workflow-kit/state.json
  ~/.codex/codex-workflow-kit/goal-bark.log
```

安装器只管理 `hooks.json`。如果同一层的 `config.toml` 中存在 inline hooks，安装会停止并提示先手动迁移，避免两套配置被 Codex 合并执行。

修改 hooks 配置前会生成带时间戳的备份。卸载模块不会删除共享 Bark 凭证。

## 本地开发

```bash
npm test
node ./bin/codex-workflow-kit.mjs list
```

测试只使用 Node 和 Python 标准库，所有 Bark 网络请求均被 mock。CI 覆盖 Ubuntu 与 macOS。

## 收录原则

新模块必须能跨项目复用，并且明确改善规范性、可靠性或效率。不收录一次性脚本、业务项目专用规则、不可迁移配置，以及仅为未来可能性准备的占位实现。

## License

[MIT](./LICENSE)
