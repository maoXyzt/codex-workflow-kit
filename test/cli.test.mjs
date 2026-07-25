import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  buildHookEntry,
  parseArgs,
  validateBarkUrl,
} from "../src/cli.mjs";

const cliPath = new URL("../bin/codex-workflow-kit.mjs", import.meta.url).pathname;

test("parseArgs 要求显式模块或 --all", () => {
  assert.deepEqual(parseArgs(["install", "hook:goal-bark"]), {
    command: "install",
    moduleId: "hook:goal-bark",
    global: false,
    sendTest: false,
  });
  assert.equal(parseArgs(["install", "--all", "--global"]).global, true);
  assert.throws(() => parseArgs(["install"]), /需要指定/);
  assert.throws(() => parseArgs(["install", "skill:missing"]), /未知模块/);
});

test("validateBarkUrl 只接受官方单设备 URL", () => {
  assert.equal(
    validateBarkUrl("https://api.day.app/device-key"),
    "device-key",
  );
  assert.throws(
    () => validateBarkUrl("https://example.com/device-key"),
    /只接受 Bark 官方 URL/,
  );
  assert.throws(
    () => validateBarkUrl("https://api.day.app/push"),
    /只接受 Bark 官方 URL/,
  );
  assert.throws(
    () => validateBarkUrl("https://api.day.app/key?x=1"),
    /只接受 Bark 官方 URL/,
  );
  assert.throws(
    () => validateBarkUrl("https://api.day.app/key%2Fother"),
    /device key 无效/,
  );
});

test("buildHookEntry 仅匹配 update_goal 并安全引用路径", () => {
  const entry = buildHookEntry({
    uvPath: "/opt/uv",
    scriptPath: "/tmp/project's hook.py",
    configPath: "/tmp/config.json",
    logPath: "/tmp/hook.log",
  });
  assert.equal(entry.matcher, "^update_goal$");
  assert.match(entry.hooks[0].command, /uv' run --no-project/);
  assert.match(entry.hooks[0].command, /project'"'"'s hook\.py/);
  assert.equal(entry.hooks[0].timeout, 5);
});

test("项目级安装、doctor 和卸载保持项目 Git 干净", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cwk-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, "project");
  const codexHome = join(root, "codex-home");
  const fakeBin = join(root, "bin");
  await mkdir(project);
  await mkdir(join(codexHome, "codex-workflow-kit"), { recursive: true });
  await mkdir(fakeBin);
  const fakeUv = join(fakeBin, "uv");
  await writeFile(fakeUv, "#!/bin/sh\nexit 0\n");
  await chmod(fakeUv, 0o755);
  const configPath = join(codexHome, "codex-workflow-kit", "config.json");
  await writeFile(
    configPath,
    `${JSON.stringify({ version: 1, bark: { deviceKey: "test-key" } })}\n`,
    { mode: 0o600 },
  );

  const git = spawnSync("git", ["init", "-b", "main"], {
    cwd: project,
    encoding: "utf8",
  });
  assert.equal(git.status, 0, git.stderr);
  const env = {
    ...process.env,
    CODEX_HOME: codexHome,
    PATH: `${fakeBin}:${process.env.PATH}`,
  };
  const invoke = (...args) =>
    spawnSync(process.execPath, [cliPath, ...args], {
      cwd: project,
      env,
      encoding: "utf8",
    });

  const installed = invoke("install", "hook:goal-bark");
  assert.equal(installed.status, 0, installed.stderr);
  assert.match(installed.stdout, /已安装 hook:goal-bark/);

  const hooksPath = join(project, ".codex", "hooks.json");
  const hooks = JSON.parse(await readFile(hooksPath, "utf8"));
  assert.equal(hooks.hooks.PostToolUse[0].matcher, "^update_goal$");
  assert.match(
    hooks.hooks.PostToolUse[0].hooks[0].command,
    /uv' run --no-project/,
  );
  const exclude = await readFile(
    join(project, ".git", "info", "exclude"),
    "utf8",
  );
  assert.match(exclude, /^\/\.codex\/hooks\.json$/m);
  assert.match(
    exclude,
    /^\/\.codex\/codex-workflow-kit\/goal_bark\.py$/m,
  );
  const statusResult = spawnSync("git", ["status", "--short"], {
    cwd: project,
    encoding: "utf8",
  });
  assert.equal(statusResult.stdout, "");
  assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  assert.equal(
    (await stat(join(codexHome, "codex-workflow-kit", "state.json"))).mode &
      0o777,
    0o600,
  );

  const diagnosed = invoke("doctor");
  assert.equal(diagnosed.status, 0, diagnosed.stderr);
  assert.match(diagnosed.stdout, /离线检查通过/);

  const upgraded = invoke("install", "--all");
  assert.equal(upgraded.status, 0, upgraded.stderr);
  assert.match(upgraded.stdout, /已升级 hook:goal-bark/);

  const globalConflict = invoke(
    "install",
    "hook:goal-bark",
    "--global",
  );
  assert.notEqual(globalConflict.status, 0);
  assert.match(globalConflict.stderr, /已安装在其他作用域/);

  const scriptPath = join(
    project,
    ".codex",
    "codex-workflow-kit",
    "goal_bark.py",
  );
  const originalScript = await readFile(scriptPath, "utf8");
  await writeFile(scriptPath, `${originalScript}\n# local edit\n`);
  const protectedUninstall = invoke("uninstall", "hook:goal-bark");
  assert.notEqual(protectedUninstall.status, 0);
  assert.match(protectedUninstall.stderr, /检测到用户改动/);
  await writeFile(scriptPath, originalScript);

  const uninstalled = invoke("uninstall", "hook:goal-bark");
  assert.equal(uninstalled.status, 0, uninstalled.stderr);
  await assert.rejects(readFile(hooksPath), /ENOENT/);
  assert.equal((await stat(configPath)).mode & 0o777, 0o600);

  const globalInstalled = invoke(
    "install",
    "hook:goal-bark",
    "--global",
  );
  assert.equal(globalInstalled.status, 0, globalInstalled.stderr);
  const globalHooks = JSON.parse(
    await readFile(join(codexHome, "hooks.json"), "utf8"),
  );
  assert.equal(globalHooks.hooks.PostToolUse[0].matcher, "^update_goal$");
  const globalUninstalled = invoke(
    "uninstall",
    "hook:goal-bark",
    "--global",
  );
  assert.equal(globalUninstalled.status, 0, globalUninstalled.stderr);
});

test("inline hooks 存在时安全停止", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cwk-inline-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, "project");
  const codexHome = join(root, "codex-home");
  const fakeBin = join(root, "bin");
  await mkdir(join(project, ".codex"), { recursive: true });
  await mkdir(join(codexHome, "codex-workflow-kit"), { recursive: true });
  await mkdir(fakeBin);
  await writeFile(
    join(project, ".codex", "config.toml"),
    "[hooks]\n",
  );
  const fakeUv = join(fakeBin, "uv");
  await writeFile(fakeUv, "#!/bin/sh\nexit 0\n");
  await chmod(fakeUv, 0o755);
  await writeFile(
    join(codexHome, "codex-workflow-kit", "config.json"),
    `${JSON.stringify({ version: 1, bark: { deviceKey: "test-key" } })}\n`,
    { mode: 0o600 },
  );
  assert.equal(
    spawnSync("git", ["init", "-b", "main"], {
      cwd: project,
      encoding: "utf8",
    }).status,
    0,
  );

  const result = spawnSync(
    process.execPath,
    [cliPath, "install", "hook:goal-bark"],
    {
      cwd: project,
      env: {
        ...process.env,
        CODEX_HOME: codexHome,
        PATH: `${fakeBin}:${process.env.PATH}`,
      },
      encoding: "utf8",
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /检测到 inline hooks/);
});
