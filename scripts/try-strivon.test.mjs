import {
  mkdtemp,
  realpath,
  mkdir,
  copyFile,
  writeFile,
  readFile,
  rm,
  symlink,
  access,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "strivon-trial-installer-")));
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "bin"));
  await copyFile(
    new URL("./try-strivon.sh", import.meta.url),
    join(root, "scripts/try-strivon.sh"),
  );
  await copyFile(
    new URL("../docker-compose.yml", import.meta.url),
    join(root, "docker-compose.yml"),
  );
  const log = join(root, "calls");
  await writeFile(
    join(root, "bin/docker"),
    `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
if [ "$1 $2" = 'compose version' ] || [ "$1" = info ]; then exit 0; fi
if [ "$1" = ps ]; then [ "$FAKE_COLLISION" != yes ] || printf 'foreigncontainer\\n'; exit 0; fi
if [ "$1" = inspect ]; then printf '/another-checkout\\n'; exit 0; fi
if [ "$1 $2" = 'volume inspect' ]; then [ "$FAKE_VOLUME" != missing ] || exit 1; printf '%s\\n' "$FAKE_ROOT"; exit 0; fi
if [ "$1" = network ]; then exit 0; fi
if [ "$1" = compose ] || [ "$1" = run ]; then exit 0; fi
exit 1
`,
    { mode: 0o755 },
  );
  const env = {
    ...process.env,
    PATH: join(root, "bin") + ":" + process.env.PATH,
    STRIVON_TRIAL_PROJECT: "strivon-trial",
    STRIVON_INSTALL_MODE: "trial",
    FAKE_ROOT: root,
    FAKE_LOG: log,
    STRIVON_TRIAL_PORT: "7334",
  };
  return {
    root,
    log,
    run: (args, extra = {}) =>
      spawnSync("bash", [join(root, "scripts/try-strivon.sh"), ...args], {
        env: { ...env, ...extra },
        encoding: "utf8",
      }),
  };
}

test("reset needs explicit confirmation before accessing Docker", async () => {
  const f = await fixture();
  try {
    const result = f.run(["reset"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("reset --yes");
    await expect(access(f.log)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("a foreign checkout label blocks every mutating Docker command", async () => {
  const f = await fixture();
  try {
    const result = f.run(["start"], { FAKE_COLLISION: "yes" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("another checkout");
    const calls = await readFile(f.log, "utf8");
    expect(calls).not.toMatch(/\b(build|up|stop|down|run)\b/);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("explicit trial reset deletes only named trial files and retains ordinary installation data", async () => {
  const f = await fixture();
  try {
    const state = join(f.root, ".strivon-trial");
    await mkdir(join(state, "secrets"), { recursive: true });
    await writeFile(join(state, "owner"), `${f.root}\nstrivon-trial\n`);
    for (const name of ["postgres_password", "database_url", "webhook_secret"])
      await writeFile(join(state, "secrets", name), "trial-fixture");
    await mkdir(join(f.root, ".secrets"));
    await writeFile(join(f.root, ".secrets", "keep"), "ordinary-installation-fixture");
    const result = f.run(["reset", "--yes"]);
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(join(f.root, ".secrets", "keep"), "utf8")).toBe(
      "ordinary-installation-fixture",
    );
    await expect(access(state)).rejects.toMatchObject({ code: "ENOENT" });
    const calls = await readFile(f.log, "utf8");
    expect(calls).toContain("--project-name strivon-trial");
    expect(calls).toContain("down --volumes");
    expect(calls).not.toContain("prune");
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("symlinked trial state is rejected without touching its target", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.root, "ordinary"));
    await writeFile(join(f.root, "ordinary/keep"), "retain");
    await symlink(join(f.root, "ordinary"), join(f.root, ".strivon-trial"));
    const result = f.run(["reset", "--yes"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("symlink");
    expect(await readFile(join(f.root, "ordinary/keep"), "utf8")).toBe("retain");
    await expect(access(f.log)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("production install exposes its selected port and starts managed HTTPS without host-side keys", async () => {
  const f = await fixture();
  try {
    const result = f.run(["start"], {
      STRIVON_INSTALL_MODE: "production",
      STRIVON_TRIAL_PROJECT: "strivon",
      STRIVON_TRIAL_PORT: "",
      FAKE_VOLUME: "missing",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(join(f.root, ".strivon/bind"), "utf8")).toBe("0.0.0.0\n");
    expect(await readFile(join(f.root, ".strivon/port"), "utf8")).toBe("7224\n");
    expect(await readFile(join(f.root, ".strivon/proxy"), "utf8")).toBe("on\n");
    const calls = await readFile(f.log, "utf8");
    expect(calls).toContain("up --detach --no-build postgres migrate pra-web pra-worker");
    expect(calls).toContain("up --detach --no-build proxy");
    expect(result.stdout).toContain("Create your account, connect GitHub");
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});
test("trial install remains local and never starts managed HTTPS", async () => {
  const f = await fixture();
  try {
    const result = f.run(["start"], { FAKE_VOLUME: "missing" });
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(join(f.root, ".strivon-trial/bind"), "utf8")).toBe("127.0.0.1\n");
    expect(await readFile(join(f.root, ".strivon-trial/proxy"), "utf8")).toBe("off\n");
    expect(await readFile(f.log, "utf8")).not.toContain("up --detach --no-build proxy");
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});
