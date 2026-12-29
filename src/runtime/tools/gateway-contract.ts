import { describe, expect, test } from "vitest";
import type { RepoToolGateway } from "../../execution/contracts.ts";
import { splitFileLines } from "./lines.ts";

/**
 * One adapter under test plus the content it serves. Adapter test files build
 * this from their own storage (mock GitHub transport or a disposable git repo)
 * so both gateways run the exact same contract scenarios.
 */
export type GatewayContractFixture = {
  name: string;
  gateway: RepoToolGateway;
  /** Paths readable at head with exactly this content. Include an empty file. */
  headFiles: Record<string, string>;
  /** Paths readable at base with exactly this content. */
  baseFiles: Record<string, string>;
  /** A head path whose content exceeds both adapters' read cap. */
  oversizedPath: string;
  /** A head path that escapes the repository through a symlink. */
  symlinkPath: string;
  /** A head path containing NUL bytes (binary). */
  binaryPath: string;
  /**
   * Directory-boundary probe: `token` occurs in a file under `dir` and in a
   * file under `outsideDir`, so prefix filtering is observable.
   */
  prefixProbe: { dir: string; outsideDir: string; token: string };
  /**
   * Result-limit probe: `dir` holds more than `listCap` files and more than
   * `searchCap` files containing `token`, so both results must be capped.
   */
  resultLimitProbe: { dir: string; token: string; listCap: number; searchCap: number };
  cleanup?: () => void | Promise<void>;
};

function rowText(rows: ReadonlyArray<{ line: number; text: string }>): string {
  return rows.map((row) => row.text).join("\n");
}

function expectedText(content: string): string {
  return splitFileLines(content).join("\n");
}

function firstMultiline(files: Record<string, string>): [string, string[]] {
  for (const [path, content] of Object.entries(files)) {
    const lines = splitFileLines(content);
    if (lines.length >= 3) return [path, lines];
  }
  throw new Error("gateway contract fixture needs a head file with at least 3 lines");
}

async function withFixture(
  createFixture: () => Promise<GatewayContractFixture> | GatewayContractFixture,
  fn: (fixture: GatewayContractFixture) => Promise<void>,
): Promise<void> {
  const fixture = await createFixture();
  try {
    await fn(fixture);
  } finally {
    await fixture.cleanup?.();
  }
}

/**
 * Runs the shared RepoToolGateway contract against one adapter. Instantiating
 * it in each adapter's test file keeps refs, containment and error codes from
 * drifting between the GitHub and local-git implementations.
 */
export function runGatewayContractTests(
  adapter: string,
  createFixture: () => Promise<GatewayContractFixture> | GatewayContractFixture,
): void {
  describe(`${adapter} RepoToolGateway contract`, () => {
    test("head reads deliver exact rows and snapshot identity", async () => {
      await withFixture(createFixture, async (fixture) => {
        for (const [path, content] of Object.entries(fixture.headFiles)) {
          if (
            path === fixture.oversizedPath ||
            path === fixture.symlinkPath ||
            path === fixture.binaryPath ||
            path.startsWith(`${fixture.resultLimitProbe.dir}/`)
          ) {
            continue;
          }
          const result = await fixture.gateway.readFile(path, "head", 1, 10_000);
          expect(result.ok, `${fixture.name} head ${path}`).toBe(true);
          if (!result.ok) continue;
          expect(result.path).toBe(path);
          expect(result.ref).toBe("head");
          expect(result.refSha).toBeTruthy();
          expect(result.snapshotId).toBeTruthy();
          expect(result.totalLines).toBe(splitFileLines(content).length);
          expect(rowText(result.rows)).toBe(expectedText(content));
          expect(result.truncated).toBe(false);
        }
      });
    });

    test("base reads deliver base content with a distinct identity", async () => {
      await withFixture(createFixture, async (fixture) => {
        let overlaps = 0;
        for (const [path, content] of Object.entries(fixture.baseFiles)) {
          const base = await fixture.gateway.readFile(path, "base", 1, 10_000);
          expect(base.ok, `${fixture.name} base ${path}`).toBe(true);
          if (!base.ok) continue;
          expect(base.ref).toBe("base");
          expect(rowText(base.rows)).toBe(expectedText(content));
          if (Object.hasOwn(fixture.headFiles, path)) {
            overlaps++;
            const head = await fixture.gateway.readFile(path, "head", 1, 10_000);
            expect(head.ok, `${fixture.name} head ${path}`).toBe(true);
            if (head.ok) {
              expect(base.refSha).not.toBe(head.refSha);
              expect(base.snapshotId).not.toBe(head.snapshotId);
            }
          }
        }
        expect(overlaps, `${fixture.name} base/head overlap`).toBeGreaterThan(0);
      });
    });

    test("missing paths are not_found", async () => {
      await withFixture(createFixture, async (fixture) => {
        const result = await fixture.gateway.readFile("src/does-not-exist.ts", "head");
        expect(result).toMatchObject({ ok: false, code: "not_found" });
      });
    });

    test("unsafe paths are rejected as invalid arguments", async () => {
      await withFixture(createFixture, async (fixture) => {
        for (const path of ["../outside.ts", "/etc/passwd", "src\\..\\x", "src/./x"]) {
          const result = await fixture.gateway.readFile(path, "head");
          expect(result, `${fixture.name} ${path}`).toMatchObject({
            ok: false,
            code: "invalid_arguments",
          });
        }
      });
    });

    test("line windows are exact, bounded and never clamp past EOF", async () => {
      await withFixture(createFixture, async (fixture) => {
        const [path, lines] = firstMultiline(fixture.headFiles);

        const middle = await fixture.gateway.readFile(path, "head", 2, 3);
        expect(middle.ok).toBe(true);
        if (middle.ok) {
          expect(middle.startLine).toBe(2);
          expect(middle.endLine).toBe(3);
          expect(rowText(middle.rows)).toBe(lines.slice(1, 3).join("\n"));
          expect(middle.truncated).toBe(lines.length > 3);
        }

        const whole = await fixture.gateway.readFile(path, "head", 1, 10_000);
        expect(whole.ok).toBe(true);
        if (whole.ok) {
          expect(whole.endLine).toBe(lines.length);
          expect(whole.truncated).toBe(false);
        }

        const pastEnd = await fixture.gateway.readFile(path, "head", lines.length + 1);
        expect(pastEnd).toMatchObject({ ok: false, code: "not_found" });
      });
    });

    test("listing and search honour exact directory boundaries", async () => {
      await withFixture(createFixture, async (fixture) => {
        const list = await fixture.gateway.listDirectory(fixture.prefixProbe.dir, "head");
        expect(list.ok).toBe(true);
        if (list.ok) {
          expect(list.entries.length).toBeGreaterThan(0);
          expect(list.completeness.status).toBe("complete");
          for (const entry of list.entries) {
            expect(
              entry.path === fixture.prefixProbe.dir ||
                entry.path.startsWith(`${fixture.prefixProbe.dir}/`),
              `${fixture.name} listed ${entry.path}`,
            ).toBe(true);
          }
        }

        const search = await fixture.gateway.searchCode(
          fixture.prefixProbe.token,
          fixture.prefixProbe.dir,
        );
        expect(search.ok).toBe(true);
        if (search.ok) {
          expect(search.items.length).toBeGreaterThan(0);
          expect(search.completeness.status).toBe("complete");
          for (const item of search.items) {
            expect(
              item.path.startsWith(`${fixture.prefixProbe.dir}/`),
              `${fixture.name} searched ${item.path}`,
            ).toBe(true);
          }
        }
      });
    });

    test("a pre-aborted signal yields aborted for every tool", async () => {
      await withFixture(createFixture, async (fixture) => {
        const controller = new AbortController();
        controller.abort();
        const signal = controller.signal;
        const first = Object.keys(fixture.headFiles)[0]!;
        expect(await fixture.gateway.readFile(first, "head", 1, 10, signal)).toMatchObject({
          ok: false,
          code: "aborted",
        });
        expect(await fixture.gateway.searchCode("needle", undefined, signal)).toMatchObject({
          ok: false,
          code: "aborted",
        });
        expect(await fixture.gateway.listDirectory("", "head", signal)).toMatchObject({
          ok: false,
          code: "aborted",
        });
      });
    });

    test("result caps are reported as explicit partial completeness", async () => {
      await withFixture(createFixture, async (fixture) => {
        const probe = fixture.resultLimitProbe;
        const list = await fixture.gateway.listDirectory(probe.dir, "head");
        expect(list.ok).toBe(true);
        if (list.ok) {
          expect(list.entries.length).toBe(probe.listCap);
          expect(list.completeness).toMatchObject({ status: "partial", reason: "result_limit" });
        }

        const search = await fixture.gateway.searchCode(probe.token, probe.dir);
        expect(search.ok).toBe(true);
        if (search.ok) {
          expect(search.items.length).toBe(probe.searchCap);
          expect(search.completeness).toMatchObject({ status: "partial", reason: "result_limit" });
        }
      });
    });

    test("oversized content is too_large, not not_found", async () => {
      await withFixture(createFixture, async (fixture) => {
        const result = await fixture.gateway.readFile(fixture.oversizedPath, "head");
        expect(result).toMatchObject({ ok: false, code: "too_large" });
      });
    });

    test("binary content is too_large, not a successful text read", async () => {
      await withFixture(createFixture, async (fixture) => {
        const result = await fixture.gateway.readFile(fixture.binaryPath, "head");
        expect(result).toMatchObject({ ok: false, code: "too_large" });
      });
    });

    test("symlinks escaping the repository are denied", async () => {
      await withFixture(createFixture, async (fixture) => {
        const result = await fixture.gateway.readFile(fixture.symlinkPath, "head");
        expect(result).toMatchObject({ ok: false, code: "denied" });
      });
    });
  });
}
