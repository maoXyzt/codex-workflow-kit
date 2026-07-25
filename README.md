# codex-workflow-kit

一组可独立安装的 Codex hooks 与 skills，只收纳能够规范开发流程、提高重复工作效率，且可跨项目迁移的模块。

0.1.0 只包含 `hook:goal-bark`：当 Codex Goal 真正进入 `complete` 或 `blocked` 终态时，通过 Bark 官方服务发送低噪音通知。普通对话结束、审批请求、暂停、恢复和 subagent 完成都不会通知。

## 要求

- macOS 或 Linux
- Node.js 22+（只用于运行安装器）
- [uv](https://docs.astral.sh/uv/getting-started/installation/)（用于稳定运行 hook）
- 已启用 [hooks](https://learn.chatgpt.com/docs/hooks) 与 [goals](https://learn.chatgpt.com/use-cases/follow-goals) 的 Codex
- [Bark 官方客户端](https://github.com/Finb/Bark/blob/master/docs/en-us/tutorial.md)中提供的推送 URL，格式为 `https://api.day.app/<device-key>`

安装器不会自动安装 uv。它会记录当前 `uv` 的绝对路径，并以 `uv run --no-project` 运行仅依赖 Python 标准库的 hook，因此不依赖 fnm 的 Node 会话，也不会读取目标项目的 Python 环境。

如果 Codex 的斜杠命令中没有 `/goal`，先运行：

```bash
codex features enable goals
```

然后重启 Codex。

## 快速开始

进入需要安装 hook 的 Git 项目，然后运行固定版本的安装器：

```bash
cd /absolute/path/to/target-repo
npx github:maoXyzt/codex-workflow-kit#0.1.0 install hook:goal-bark
```

项目级安装始终作用于当前 Git 项目。首次安装会隐藏读取 Bark URL；请粘贴 Bark 客户端提供的完整推送 URL。

安装完成后：

1. 重启 Codex。
2. 按 Codex 提示信任当前项目的 `.codex` 配置。
3. 在 Codex 中运行 `/hooks`，审查并信任新 hook。
4. 在刚才的终端中发送测试通知：

```bash
npx github:maoXyzt/codex-workflow-kit#0.1.0 doctor --send-test
```

成功时会输出：

```text
离线检查通过。
测试通知已发送。
```

同时 Bark 会收到“codex-workflow-kit：测试通知”。测试通知只验证安装和 Bark 连接；正常通知只会在 Goal 进入 `complete` 或 `blocked` 时发送。

安装器不会绕过 Codex 的项目或 hook 信任，也不会在安装时自动发送测试通知。

## 命令

本项目不发布到 npm，所有命令都通过固定 GitHub tag 运行。项目级命令应从目标 Git 项目内运行。

```bash
# 安装到当前项目
npx github:maoXyzt/codex-workflow-kit#0.1.0 install hook:goal-bark

# 安装到用户级
npx github:maoXyzt/codex-workflow-kit#0.1.0 install hook:goal-bark --global

# 列出模块和安装位置
npx github:maoXyzt/codex-workflow-kit#0.1.0 list

# 离线检查；加 --send-test 会发送测试通知
npx github:maoXyzt/codex-workflow-kit#0.1.0 doctor --send-test

# 从当前项目卸载
npx github:maoXyzt/codex-workflow-kit#0.1.0 uninstall hook:goal-bark

# 从用户级卸载
npx github:maoXyzt/codex-workflow-kit#0.1.0 uninstall hook:goal-bark --global
```

重复执行 `install` 即升级。升级和卸载前会校验脚本哈希及完整 hook 条目；如果检测到用户改动，操作会停止并列出冲突，不提供 `--force`。

同一模块不能同时安装到全局和项目级。需要切换时，先从原作用域显式卸载，再重新安装。一个模块可以分别安装到多个项目。

项目级安装默认把精确路径写入 `.git/info/exclude`，不会修改仓库的 `.gitignore`，也不会让安装产物出现在提交中。如果相关 `.codex` 文件已经被 Git 跟踪，安装器会询问是否把该模块作为团队共享配置安装；拒绝后安装停止，不会自动切换作用域。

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

确认 `list` 显示没有已安装模块后，如需彻底清理私有数据，可手动删除 `config.json`、`state.json` 和 `goal-bark.log`。使用了自定义 `CODEX_HOME` 时，请删除对应目录中的同名文件。

## 排错

- `/hooks` 中看不到 hook：确认已经重启 Codex，并信任当前项目的 `.codex` 配置。
- 普通对话结束后没有通知：这是预期行为；只有 Goal 进入 `complete` 或 `blocked` 才会通知。
- `doctor` 报告 uv 不可执行：uv 的安装位置已经变化，重复执行 `install` 更新记录。
- 测试通知失败：先查看 `goal-bark.log`；日志只记录时间、事件和错误类型，不包含 Bark device key。
- 安装提示存在 inline hooks：本安装器要求同一配置层只使用 `hooks.json`，请按提示手动迁移或改用其他作用域。

## 本地开发

```bash
npm test
node ./bin/codex-workflow-kit.mjs list
```

测试只使用 Node 和 Python 标准库，所有 Bark 网络请求均被 mock。CI 覆盖 Ubuntu 与 macOS。

## 发布

推送 tag 后，CI 会先完成 Ubuntu 与 macOS 测试，全部通过后才创建同名 GitHub Release。Release 内容使用 GitHub 自动生成的 changelog；测试失败时不会发布。

## 收录原则

新模块必须能跨项目复用，并且明确改善规范性、可靠性或效率。不收录一次性脚本、业务项目专用规则、不可迁移配置，以及仅为未来可能性准备的占位实现。

## License

[MIT](./LICENSE)
