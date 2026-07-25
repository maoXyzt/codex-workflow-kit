import { createHash } from "node:crypto";
import {
  access,
  appendFile,
  chmod,
  copyFile,
  mkdir,
  readFile,
  realpath,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const MODULE_ID = "hook:goal-bark";
const STATE_VERSION = 1;
const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const moduleSource = join(
  packageRoot,
  "modules",
  "hook-goal-bark",
  "goal_bark.py",
);

const usage = `用法：
  codex-workflow-kit install ${MODULE_ID} [--global]
  codex-workflow-kit install --all [--global]
  codex-workflow-kit uninstall ${MODULE_ID} [--global]
  codex-workflow-kit list
  codex-workflow-kit doctor [--send-test]

默认安装到当前 Git 项目；只有显式传入 --global 才安装到用户级。`;

function getPaths(env = process.env) {
  const codexHome = resolve(env.CODEX_HOME || join(homedir(), ".codex"));
  const privateDir = join(codexHome, "codex-workflow-kit");
  return {
    codexHome,
    privateDir,
    configPath: join(privateDir, "config.json"),
    statePath: join(privateDir, "state.json"),
    logPath: join(privateDir, "goal-bark.log"),
  };
}

export function parseArgs(argv) {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    return { command: "help" };
  }

  const [command, ...rest] = argv;
  if (!["install", "uninstall", "list", "doctor"].includes(command)) {
    throw new Error(`未知命令：${command}\n\n${usage}`);
  }

  const global = rest.includes("--global");
  const all = rest.includes("--all");
  const sendTest = rest.includes("--send-test");
  const positional = rest.filter((arg) => !arg.startsWith("--"));
  const knownFlags = new Set(["--global", "--all", "--send-test"]);
  const unknownFlag = rest.find(
    (arg) => arg.startsWith("--") && !knownFlags.has(arg),
  );
  if (unknownFlag) {
    throw new Error(`未知参数：${unknownFlag}`);
  }

  if (command === "install") {
    if (sendTest || (all && positional.length > 0) || (!all && positional.length !== 1)) {
      throw new Error(`install 需要指定 ${MODULE_ID} 或 --all`);
    }
    if (!all && positional[0] !== MODULE_ID) {
      throw new Error(`未知模块：${positional[0]}`);
    }
  } else if (command === "uninstall") {
    if (all || sendTest || positional.length !== 1) {
      throw new Error(`uninstall 需要指定 ${MODULE_ID}`);
    }
    if (positional[0] !== MODULE_ID) {
      throw new Error(`未知模块：${positional[0]}`);
    }
  } else if (command === "list") {
    if (rest.length > 0) {
      throw new Error("list 不接受参数");
    }
  } else if (command === "doctor") {
    if (global || all || positional.length > 0) {
      throw new Error("doctor 只接受 --send-test");
    }
  }

  return {
    command,
    moduleId: command === "install" || command === "uninstall" ? MODULE_ID : null,
    global,
    sendTest,
  };
}

export function validateBarkUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Bark URL 无效");
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "api.day.app" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    parts.length !== 1 ||
    parts[0] === "push" ||
    parts[0] === "mcp"
  ) {
    throw new Error("只接受 Bark 官方 URL：https://api.day.app/<device-key>");
  }

  const deviceKey = decodeURIComponent(parts[0]);
  if (!deviceKey || /[/\s\u0000-\u001f]/.test(deviceKey)) {
    throw new Error("Bark device key 无效");
  }
  return deviceKey;
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

export function buildHookEntry({ uvPath, scriptPath, configPath, logPath }) {
  return {
    matcher: "^update_goal$",
    hooks: [
      {
        type: "command",
        command: [
          shellQuote(uvPath),
          "run",
          "--no-project",
          shellQuote(scriptPath),
          "--config",
          shellQuote(configPath),
          "--log",
          shellQuote(logPath),
        ].join(" "),
        timeout: 5,
        statusMessage: "正在发送 Goal 通知",
      },
    ],
  };
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd,
    encoding: "utf8",
    stdio: options.stdio || ["ignore", "pipe", "pipe"],
    env: options.env || process.env,
  });
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function isExecutable(path) {
  try {
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findExecutable(name, env = process.env) {
  for (const item of (env.PATH || "").split(":")) {
    if (!item) continue;
    const candidate = join(item, name);
    if (await isExecutable(candidate)) {
      return resolve(candidate);
    }
  }
  return null;
}

async function hashFile(path) {
  const content = await readFile(path);
  return createHash("sha256").update(content).digest("hex");
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalJson);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalJson(value[key])]),
    );
  }
  return value;
}

function equalJson(left, right) {
  return (
    JSON.stringify(canonicalJson(left)) ===
    JSON.stringify(canonicalJson(right))
  );
}

async function readJson(path, fallback) {
  if (!(await exists(path))) return fallback;
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error(`无法解析 JSON：${path}`);
  }
}

async function writeJson(path, value, mode = 0o644) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp-${process.pid}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode });
  await chmod(temporary, mode);
  await rename(temporary, path);
}

async function loadState(paths) {
  const state = await readJson(paths.statePath, {
    version: STATE_VERSION,
    installations: [],
  });
  if (
    state.version !== STATE_VERSION ||
    !Array.isArray(state.installations)
  ) {
    throw new Error(`状态文件格式不受支持：${paths.statePath}`);
  }
  return state;
}

async function saveState(paths, state) {
  await mkdir(paths.privateDir, { recursive: true, mode: 0o700 });
  await chmod(paths.privateDir, 0o700);
  await writeJson(paths.statePath, state, 0o600);
}

async function promptYesNo(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(`${question} 需要交互式终端确认`);
  }
  process.stdout.write(`${question} [y/N] `);
  return new Promise((resolvePromise) => {
    process.stdin.resume();
    process.stdin.once("data", (data) => {
      process.stdin.pause();
      const answer = data.toString().trim().toLowerCase();
      resolvePromise(answer === "y" || answer === "yes");
    });
  });
}

async function promptSecret(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stdin.setRawMode) {
    throw new Error("首次配置 Bark URL 需要交互式终端");
  }

  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");

  return new Promise((resolvePromise, rejectPromise) => {
    let value = "";
    const cleanup = () => {
      process.stdin.off("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };
    const onData = (data) => {
      for (const character of data) {
        if (character === "\u0003") {
          cleanup();
          rejectPromise(new Error("已取消"));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolvePromise(value);
          return;
        }
        if (character === "\u007f") {
          value = value.slice(0, -1);
        } else if (character >= " ") {
          value += character;
        }
      }
    };
    process.stdin.on("data", onData);
  });
}

async function ensureConfig(paths, { reinstall }) {
  const current = await readJson(paths.configPath, null);
  if (current) {
    if (
      current.version !== STATE_VERSION ||
      typeof current.bark?.deviceKey !== "string" ||
      !current.bark.deviceKey
    ) {
      throw new Error(`Bark 配置格式无效：${paths.configPath}`);
    }
    await chmod(paths.configPath, 0o600);
    if (!reinstall || !process.stdin.isTTY || !process.stdout.isTTY) {
      return;
    }
    if (!(await promptYesNo("是否更新共享的 Bark URL？"))) return;
  }

  const url = await promptSecret("请输入 Bark 官方推送 URL（输入不可见）：");
  const deviceKey = validateBarkUrl(url);
  await writeJson(
    paths.configPath,
    { version: STATE_VERSION, bark: { deviceKey } },
    0o600,
  );
}

async function findProject(cwd) {
  const result = run("git", ["rev-parse", "--show-toplevel"], { cwd });
  if (result.status !== 0) {
    return { root: resolve(cwd), git: false };
  }
  return { root: await realpath(result.stdout.trim()), git: true };
}

function projectRelative(root, path) {
  const value = relative(root, path).split(sep).join("/");
  return `/${value}`;
}

async function isTracked(projectRoot, path) {
  const target = relative(projectRoot, path);
  const result = run(
    "git",
    ["ls-files", "--error-unmatch", "--", target],
    { cwd: projectRoot },
  );
  return result.status === 0;
}

async function rejectInlineHooks(configPath) {
  if (!(await exists(configPath))) return;
  const content = await readFile(configPath, "utf8");
  if (/^\s*\[{1,2}\s*hooks(?:[.\]\s])/m.test(content)) {
    throw new Error(
      `检测到 inline hooks：${configPath}\n安装器只管理 hooks.json；请先手动迁移，或改用其他作用域。`,
    );
  }
}

function installationLabel(item) {
  return item.scope === "global" ? "全局" : `项目 ${item.projectRoot}`;
}

async function backup(path) {
  if (!(await exists(path))) return null;
  const timestamp = new Date().toISOString().replaceAll(":", "-");
  const target = `${path}.backup-${timestamp}`;
  await copyFile(path, target);
  await chmod(target, 0o600);
  return target;
}

function findEntry(config, entry) {
  const groups = config.hooks?.PostToolUse;
  return Array.isArray(groups)
    ? groups.findIndex((candidate) => equalJson(candidate, entry))
    : -1;
}

function hasManagedOrphan(config) {
  const groups = config.hooks?.PostToolUse;
  if (!Array.isArray(groups)) return false;
  return groups.some((group) =>
    Array.isArray(group?.hooks) &&
    group.hooks.some(
      (hook) =>
        typeof hook?.command === "string" &&
        hook.command.includes("codex-workflow-kit") &&
        hook.command.includes("goal_bark.py"),
    ),
  );
}

async function addExcludes(projectRoot, entries) {
  const excludePath = join(projectRoot, ".git", "info", "exclude");
  await mkdir(dirname(excludePath), { recursive: true });
  const content = (await exists(excludePath))
    ? await readFile(excludePath, "utf8")
    : "";
  const lines = new Set(content.split(/\r?\n/));
  const added = entries.filter((entry) => !lines.has(entry));
  if (added.length > 0) {
    const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
    await appendFile(excludePath, `${prefix}${added.join("\n")}\n`);
  }
  return added;
}

async function removeExcludes(projectRoot, entries) {
  if (!entries?.length) return;
  const excludePath = join(projectRoot, ".git", "info", "exclude");
  if (!(await exists(excludePath))) return;
  const remove = new Set(entries);
  const content = await readFile(excludePath, "utf8");
  const filtered = content
    .split(/\r?\n/)
    .filter((line) => !remove.has(line))
    .join("\n");
  await writeFile(excludePath, filtered.endsWith("\n") ? filtered : `${filtered}\n`);
}

async function verifyOwnedInstallation(item) {
  const conflicts = [];
  if (!(await exists(item.scriptPath))) {
    conflicts.push(`脚本缺失：${item.scriptPath}`);
  } else if ((await hashFile(item.scriptPath)) !== item.scriptHash) {
    conflicts.push(`脚本已被修改：${item.scriptPath}`);
  }

  if (!(await exists(item.hooksPath))) {
    conflicts.push(`hooks 配置缺失：${item.hooksPath}`);
  } else {
    const config = await readJson(item.hooksPath, null);
    if (findEntry(config, item.hookEntry) < 0) {
      conflicts.push(`hook 条目已被修改或删除：${item.hooksPath}`);
    }
  }
  return conflicts;
}

async function install(options) {
  const paths = getPaths();
  const uvPath = await findExecutable("uv");
  if (!uvPath) {
    throw new Error(
      "未找到 uv。请先按 https://docs.astral.sh/uv/getting-started/installation/ 安装，再重试。",
    );
  }

  const state = await loadState(paths);
  const project = options.global ? null : await findProject(process.cwd());
  if (project && !project.git) {
    console.warn("警告：当前目录不是 Git 仓库，将继续安装，但无法写入 .git/info/exclude。");
  }
  const targetKey = options.global ? "global" : project.root;
  const existing = state.installations.find(
    (item) =>
      item.moduleId === MODULE_ID &&
      (item.scope === "global" ? "global" : item.projectRoot) === targetKey,
  );
  const otherScope = state.installations.filter(
    (item) =>
      item.moduleId === MODULE_ID &&
      (options.global ? item.scope === "project" : item.scope === "global"),
  );
  if (otherScope.length > 0) {
    throw new Error(
      `${MODULE_ID} 已安装在其他作用域：\n${otherScope
        .map((item) => `- ${installationLabel(item)}`)
        .join("\n")}\n请先显式卸载，再切换作用域。`,
    );
  }
  if (existing) {
    const conflicts = await verifyOwnedInstallation(existing);
    if (conflicts.length > 0) {
      throw new Error(`检测到用户改动，已停止升级：\n${conflicts.join("\n")}`);
    }
  }

  const base = options.global ? paths.codexHome : join(project.root, ".codex");
  const hooksPath = join(base, "hooks.json");
  const inlineConfigPath = join(base, "config.toml");
  const scriptPath = join(base, "codex-workflow-kit", "goal_bark.py");
  await rejectInlineHooks(inlineConfigPath);

  let shared = existing?.shared ?? false;
  if (!options.global && project.git) {
    const tracked =
      (await isTracked(project.root, hooksPath)) ||
      (await isTracked(project.root, scriptPath));
    if (tracked && !existing?.shared) {
      shared = await promptYesNo(
        "相关 .codex 文件已被 Git 跟踪，是否将本模块作为可共享配置安装？",
      );
      if (!shared) {
        throw new Error("已停止项目级安装。可改用 --global，或确认共享安装。");
      }
    }
  }

  await ensureConfig(paths, { reinstall: Boolean(existing) });
  await mkdir(dirname(scriptPath), { recursive: true, mode: 0o700 });
  const entry = buildHookEntry({
    uvPath,
    scriptPath,
    configPath: paths.configPath,
    logPath: paths.logPath,
  });
  const hooksExisted = await exists(hooksPath);
  const hooksConfig = await readJson(hooksPath, { hooks: {} });
  if (
    typeof hooksConfig !== "object" ||
    hooksConfig === null ||
    Array.isArray(hooksConfig) ||
    typeof hooksConfig.hooks !== "object" ||
    hooksConfig.hooks === null ||
    Array.isArray(hooksConfig.hooks)
  ) {
    throw new Error(`hooks.json 结构无效：${hooksPath}`);
  }
  if (
    hooksConfig.hooks.PostToolUse !== undefined &&
    !Array.isArray(hooksConfig.hooks.PostToolUse)
  ) {
    throw new Error(`hooks.PostToolUse 必须是数组：${hooksPath}`);
  }
  if (!existing && hasManagedOrphan(hooksConfig)) {
    throw new Error(
      `发现未纳入状态管理的 goal-bark 条目：${hooksPath}\n请先手动核对并移除。`,
    );
  }

  const backupPath = await backup(hooksPath);
  if (existing) {
    const index = findEntry(hooksConfig, existing.hookEntry);
    hooksConfig.hooks.PostToolUse.splice(index, 1);
  }
  if (!Array.isArray(hooksConfig.hooks.PostToolUse)) {
    hooksConfig.hooks.PostToolUse = [];
  }
  hooksConfig.hooks.PostToolUse.push(entry);

  await copyFile(moduleSource, scriptPath);
  await chmod(scriptPath, 0o644);
  await writeJson(hooksPath, hooksConfig);

  let excludeEntries = existing?.excludeEntries || [];
  if (
    !options.global &&
    project.git &&
    shared &&
    existing &&
    !existing.shared
  ) {
    const managedPaths = new Set([
      projectRelative(project.root, hooksPath),
      projectRelative(project.root, scriptPath),
    ]);
    const managedExcludes = excludeEntries.filter((entry) =>
      managedPaths.has(entry),
    );
    await removeExcludes(project.root, managedExcludes);
    excludeEntries = excludeEntries.filter(
      (entry) => !managedPaths.has(entry),
    );
  }
  if (!options.global && project.git && !shared) {
    const requested = [
      projectRelative(project.root, hooksPath),
      projectRelative(project.root, scriptPath),
    ];
    if (backupPath) requested.push(projectRelative(project.root, backupPath));
    const added = await addExcludes(project.root, requested);
    excludeEntries = [...new Set([...excludeEntries, ...added])];
  } else if (!options.global && project.git && backupPath) {
    const added = await addExcludes(project.root, [
      projectRelative(project.root, backupPath),
    ]);
    excludeEntries = [...new Set([...excludeEntries, ...added])];
  }

  const installation = {
    moduleId: MODULE_ID,
    scope: options.global ? "global" : "project",
    ...(options.global ? {} : { projectRoot: project.root }),
    hooksPath,
    hooksFileCreated: existing?.hooksFileCreated ?? !hooksExisted,
    scriptPath,
    scriptHash: await hashFile(scriptPath),
    hookEntry: entry,
    uvPath,
    shared,
    excludeEntries,
    installedAt: new Date().toISOString(),
  };
  state.installations = state.installations.filter((item) => item !== existing);
  state.installations.push(installation);
  await saveState(paths, state);

  console.log(`${existing ? "已升级" : "已安装"} ${MODULE_ID}（${installationLabel(installation)}）。`);
  console.log("请重启 Codex，然后运行 /hooks 审查并信任该 hook。");
  console.log("安装过程未发送测试通知；需要时运行 doctor --send-test。");
}

async function uninstall(options) {
  const paths = getPaths();
  const state = await loadState(paths);
  const project = options.global ? null : await findProject(process.cwd());
  const targetKey = options.global ? "global" : project.root;
  const installation = state.installations.find(
    (item) =>
      item.moduleId === MODULE_ID &&
      (item.scope === "global" ? "global" : item.projectRoot) === targetKey,
  );
  if (!installation) {
    throw new Error(`${MODULE_ID} 未安装在当前作用域`);
  }

  const conflicts = await verifyOwnedInstallation(installation);
  if (conflicts.length > 0) {
    throw new Error(`检测到用户改动，已停止卸载：\n${conflicts.join("\n")}`);
  }

  const hooksConfig = await readJson(installation.hooksPath, null);
  const index = findEntry(hooksConfig, installation.hookEntry);
  const backupPath = await backup(installation.hooksPath);
  hooksConfig.hooks.PostToolUse.splice(index, 1);
  if (hooksConfig.hooks.PostToolUse.length === 0) {
    delete hooksConfig.hooks.PostToolUse;
  }

  if (
    installation.hooksFileCreated &&
    Object.keys(hooksConfig.hooks).length === 0 &&
    Object.keys(hooksConfig).length === 1
  ) {
    await unlink(installation.hooksPath);
  } else {
    await writeJson(installation.hooksPath, hooksConfig);
  }
  await unlink(installation.scriptPath);
  try {
    await rmdir(dirname(installation.scriptPath));
  } catch {
    // 目录包含其他内容时保留。
  }

  if (installation.scope === "project" && project.git) {
    const managedPaths = new Set([
      projectRelative(installation.projectRoot, installation.hooksPath),
      projectRelative(installation.projectRoot, installation.scriptPath),
    ]);
    await removeExcludes(
      installation.projectRoot,
      installation.excludeEntries.filter((entry) => managedPaths.has(entry)),
    );
    if (backupPath) {
      await addExcludes(installation.projectRoot, [
        projectRelative(installation.projectRoot, backupPath),
      ]);
    }
  }
  state.installations = state.installations.filter(
    (item) => item !== installation,
  );
  await saveState(paths, state);
  console.log(`已卸载 ${MODULE_ID}（${installationLabel(installation)}）。`);
  console.log(`共享 Bark 配置仍保留在 ${paths.configPath}`);
}

async function listModules() {
  const paths = getPaths();
  const state = await loadState(paths);
  console.log(`可用模块：\n- ${MODULE_ID}`);
  if (state.installations.length === 0) {
    console.log("\n当前没有已安装模块。");
    return;
  }
  console.log("\n已安装：");
  for (const item of state.installations) {
    console.log(`- ${item.moduleId}（${installationLabel(item)}）`);
  }
}

async function doctor({ sendTest }) {
  const paths = getPaths();
  const state = await loadState(paths);
  const problems = [];
  const config = await readJson(paths.configPath, null);
  if (!config?.bark?.deviceKey) {
    problems.push(`Bark 配置缺失或无效：${paths.configPath}`);
  } else {
    const configStat = await stat(paths.configPath);
    if ((configStat.mode & 0o777) !== 0o600) {
      problems.push(`Bark 配置权限应为 0600：${paths.configPath}`);
    }
  }
  if (await exists(paths.statePath)) {
    const stateStat = await stat(paths.statePath);
    if ((stateStat.mode & 0o777) !== 0o600) {
      problems.push(`状态文件权限应为 0600：${paths.statePath}`);
    }
  }

  for (const item of state.installations) {
    if (!(await isExecutable(item.uvPath))) {
      problems.push(`uv 不可执行：${item.uvPath}`);
    }
    problems.push(...(await verifyOwnedInstallation(item)));
  }
  if (state.installations.length === 0) {
    problems.push("没有已安装模块");
  }

  if (problems.length > 0) {
    console.error(`doctor 发现问题：\n${problems.map((item) => `- ${item}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  console.log("离线检查通过。");

  if (sendTest) {
    const item = state.installations[0];
    const result = run(
      item.uvPath,
      [
        "run",
        "--no-project",
        item.scriptPath,
        "--config",
        paths.configPath,
        "--log",
        paths.logPath,
        "--send-test",
      ],
      { stdio: "inherit" },
    );
    if (result.status !== 0) {
      throw new Error(`测试通知发送失败；详见 ${paths.logPath}`);
    }
    console.log("测试通知已发送。");
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.command === "help") {
    console.log(usage);
  } else if (options.command === "install") {
    await install(options);
  } else if (options.command === "uninstall") {
    await uninstall(options);
  } else if (options.command === "list") {
    await listModules();
  } else if (options.command === "doctor") {
    await doctor(options);
  }
}
