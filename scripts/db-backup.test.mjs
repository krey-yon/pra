import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("backup refuses partial dumps and restore validates before creating a new database", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-backup-"));
  try {
    const backup = join(dir, "db copy.gpg");
    const log = join(dir, "commands");
    writeFileSync(
      join(dir, "docker"),
      `#!/bin/bash
echo "$*" >> "$LOG"
case "$*" in
  *pg_dump*) echo fixture; exit "$DUMP_STATUS" ;;
  *pg_restore*) grep -qx fixture ;;
esac
`,
      { mode: 0o700 },
    );
    writeFileSync(
      join(dir, "gpg"),
      `#!/bin/bash
if [[ $1 == --decrypt ]]; then cat "$3"; else cat; fi
`,
      { mode: 0o700 },
    );
    const run = (script, args, dumpStatus = 0) =>
      spawnSync("bash", [`scripts/${script}-db.sh`, ...args], {
        env: {
          ...process.env,
          PATH: dir + ":" + process.env.PATH,
          LOG: log,
          DUMP_STATUS: String(dumpStatus),
        },
      }).status;
    expect(run("backup", ["recipient", backup], 1)).not.toBe(0);
    expect(existsSync(backup)).toBe(false);
    expect(run("backup", ["recipient", backup])).toBe(0);
    expect(run("backup", ["recipient", backup])).not.toBe(0);
    expect(run("restore", [backup, "pra"])).not.toBe(0);
    expect(run("restore", [backup, "--help"])).not.toBe(0);
    expect(run("restore", [backup, "drill"])).toBe(0);
    expect(readFileSync(log, "utf8")).toMatch(
      /pg_restore --list[\s\S]*createdb -U pra -- drill[\s\S]*--single-transaction .*--dbname=drill/,
    );
    writeFileSync(backup, "corrupt");
    expect(run("restore", [backup, "invalid"])).not.toBe(0);
    expect(readFileSync(log, "utf8")).not.toContain("createdb -U pra -- invalid");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
