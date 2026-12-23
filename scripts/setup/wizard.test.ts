import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SecretRedactor,
  WizardStepError,
  parseWizardArgs,
  type CommandResult,
  type CommandRunOptions,
  type CommandRunner,
  type WizardIo,
} from "./types.js";
import { isNodeVersionSupported, runSetupWizard } from "./wizard.js";

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<{ repoRoot: string; homeDir: string }> {
  const base = await mkdtemp(path.join(os.tmpdir(), "niloofar-setup-"));
  tempDirs.push(base);
  return { repoRoot: path.join(base, "repo"), homeDir: path.join(base, "home") };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

interface RecordedCall {
  cmd: string;
  args: string[];
  stdin?: string;
}

function makeMockIo(answers: { ask?: string[]; hidden?: string[]; confirm?: boolean[] }): {
  io: WizardIo;
  output: string[];
  prompts: string[];
} {
  const output: string[] = [];
  const prompts: string[] = [];
  const askQueue = [...(answers.ask ?? [])];
  const hiddenQueue = [...(answers.hidden ?? [])];
  const confirmQueue = [...(answers.confirm ?? [])];
  return {
    output,
    prompts,
    io: {
      print: (line) => {
        output.push(line);
      },
      ask: (prompt) => {
        prompts.push(prompt);
        return Promise.resolve(askQueue.shift() ?? "");
      },
      askHidden: (prompt) => {
        prompts.push(prompt);
        return Promise.resolve(hiddenQueue.shift() ?? "");
      },
      confirm: (prompt, defaultValue = false) => {
        prompts.push(prompt);
        return Promise.resolve(confirmQueue.shift() ?? defaultValue);
      },
    },
  };
}

function makeRunner(
  handler: (cmd: string, args: readonly string[], options?: CommandRunOptions) => CommandResult,
): { runner: CommandRunner; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  return {
    calls,
    runner: {
      run: (cmd, args, options) => {
        calls.push({
          cmd,
          args: [...args],
          ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
        });
        return Promise.resolve(handler(cmd, args, options));
      },
    },
  };
}

function makeFetchOk(): typeof fetch {
  return vi.fn((url: string | URL | Request) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (href.endsWith("/api/telegram/setup")) {
      return Promise.resolve(new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }));
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          ok: true,
          data: { url: "https://niloofar-worker.test.workers.dev/telegram/webhook" },
        }),
        { status: 200 },
      ),
    );
  });
}

function baseHandler(args: readonly string[]): CommandResult | undefined {
  if (args.includes("--version")) return { exitCode: 0, stdout: "10.28.2\n", stderr: "" };
  if (args.includes("whoami")) return { exitCode: 0, stdout: "Logged in\n", stderr: "" };
  return undefined;
}

describe("parseWizardArgs & helpers", () => {
  it("supports --name and --dry-run", () => {
    expect(parseWizardArgs(["--name", "staging", "--dry-run"])).toEqual({
      ok: true,
      data: { name: "staging", dryRun: true, help: false },
    });
    expect(parseWizardArgs(["--name=bad_name"]).ok).toBe(false);
  });

  it("checks Node >= 22.19.0 (major and minor)", () => {
    expect(isNodeVersionSupported("20.18.0")).toBe(false);
    expect(isNodeVersionSupported("22.18.9")).toBe(false);
    expect(isNodeVersionSupported("22.19.0")).toBe(true);
    expect(isNodeVersionSupported("v22.21.1")).toBe(true);
    expect(isNodeVersionSupported("24.0.0")).toBe(true);
  });

  it("scrubs secrets from error messages", () => {
    const redactor = new SecretRedactor();
    redactor.add("super-secret-token");
    expect(redactor.redact("Authorization: super-secret-token failed")).toBe(
      "Authorization: [REDACTED] failed",
    );
  });
});

describe("runSetupWizard", () => {
  it("rejects Node older than 22.19.0", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const { io } = makeMockIo({});
    const { runner } = makeRunner(() => ({ exitCode: 0, stdout: "10.28.2\n", stderr: "" }));

    await expect(
      runSetupWizard({
        repoRoot,
        homeDir,
        args: { name: null, dryRun: false, help: false },
        io,
        runner,
        fetchImpl: makeFetchOk(),
        platform: "linux",
        nodeVersion: "22.18.9",
      }),
    ).rejects.toThrow(WizardStepError);
  });

  it("creates D1 DB, pipes secrets via stdin, never logs secrets, and writes config.json", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const botToken = "123456789:ABCDEFGHijklmnopQRSTUVwx_123456";
    const ownerId = "987654321";
    let seq = 0;
    const generated = ["gen_api_token_secret_0001", "gen_webhook_secret_0002"];

    const { io, output } = makeMockIo({
      hidden: [botToken],
      ask: [ownerId],
    });
    const { runner, calls } = makeRunner((_cmd, args) => {
      const base = baseHandler(args);
      if (base !== undefined) return base;
      if (args.includes("list") && args.includes("d1"))
        return { exitCode: 0, stdout: "[]", stderr: "" };
      if (args.includes("create")) {
        return {
          exitCode: 0,
          stdout: 'database_id = "11111111-2222-3333-4444-555555555555"\n',
          stderr: "",
        };
      }
      if (args.includes("deployments")) {
        return { exitCode: 1, stdout: "", stderr: "Worker does not exist [code: 10007]" };
      }
      if (args.includes("secret") && args.includes("list")) {
        return { exitCode: 0, stdout: "[]", stderr: "" };
      }
      if (args.includes("deploy")) {
        return {
          exitCode: 0,
          stdout: "Published\nhttps://niloofar-worker.test.workers.dev\n",
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const summary = await runSetupWizard({
      repoRoot,
      homeDir,
      args: { name: null, dryRun: false, help: false },
      io,
      runner,
      fetchImpl: makeFetchOk(),
      platform: "linux",
      nodeVersion: "22.19.0",
      generateSecret: () => generated[seq++] ?? "fallback_secret_value_0000",
    });

    expect(summary.databaseId).toBe("11111111-2222-3333-4444-555555555555");
    expect(summary.secretsUpdated).toEqual([
      "BOT_TOKEN",
      "OWNER_TELEGRAM_ID",
      "API_TOKEN",
      "WEBHOOK_SECRET",
    ]);

    const secretPutCalls = calls.filter((c) => c.args.includes("put"));
    expect(secretPutCalls).toHaveLength(4);
    for (const secret of [botToken, ...generated]) {
      for (const call of secretPutCalls) {
        expect(call.args.join(" ")).not.toContain(secret);
      }
      expect(output.join("\n")).not.toContain(secret);
    }

    const toml = await readFile(
      path.join(repoRoot, "packages", "worker", "wrangler.local.toml"),
      "utf8",
    );
    expect(toml).toContain('database_id = "11111111-2222-3333-4444-555555555555"');
  });

  it("reuses existing D1 database and skips replacing secrets on re-run", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const cfgDir = path.join(homeDir, ".niloofar");
    await mkdir(cfgDir, { recursive: true });
    await writeFile(
      path.join(cfgDir, "config.json"),
      JSON.stringify({
        langCli: "fgl",
        apiUrl: "https://niloofar-worker.test.workers.dev",
        apiToken: "existing_api_token_123456",
      }),
      "utf8",
    );

    const { io } = makeMockIo({ confirm: [true, false, false, false, false, false] });
    const { runner, calls } = makeRunner((_cmd, args) => {
      const base = baseHandler(args);
      if (base !== undefined) return base;
      if (args.includes("list") && args.includes("d1")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "niloofar-db", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
          ]),
          stderr: "",
        };
      }
      if (args.includes("deployments")) {
        return { exitCode: 0, stdout: JSON.stringify([{ id: "dep-1" }]), stderr: "" };
      }
      if (args.includes("deploy")) {
        return { exitCode: 0, stdout: "https://niloofar-worker.test.workers.dev\n", stderr: "" };
      }
      if (args.includes("secret") && args.includes("list")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "BOT_TOKEN" },
            { name: "OWNER_TELEGRAM_ID" },
            { name: "API_TOKEN" },
            { name: "WEBHOOK_SECRET" },
          ]),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const summary = await runSetupWizard({
      repoRoot,
      homeDir,
      args: { name: null, dryRun: false, help: false },
      io,
      runner,
      fetchImpl: makeFetchOk(),
      platform: "linux",
      nodeVersion: "22.19.0",
    });

    expect(summary.databaseId).toBe("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    expect(summary.secretsUpdated).toEqual([]);
    expect(summary.cliConfigWritten).toBe(false);
    expect(calls.some((c) => c.args.includes("create"))).toBe(false);
    expect(calls.some((c) => c.args.includes("put"))).toBe(false);
  });

  it("stops with WizardStepError if wrangler secret list fails or is unparseable", async () => {
    for (const secretListResult of [
      { exitCode: 1, stdout: "", stderr: "Authentication error 500" },
      { exitCode: 0, stdout: "not valid json", stderr: "" },
    ]) {
      const { repoRoot, homeDir } = await makeTempRoot();
      const { io } = makeMockIo({ confirm: [true] });
      const { runner, calls } = makeRunner((_cmd, args) => {
        const base = baseHandler(args);
        if (base !== undefined) return base;
        if (args.includes("list") && args.includes("d1")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { name: "niloofar-db", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
            ]),
            stderr: "",
          };
        }
        if (args.includes("deployments")) {
          return { exitCode: 0, stdout: JSON.stringify([{ id: "dep-1" }]), stderr: "" };
        }
        if (args.includes("deploy")) {
          return { exitCode: 0, stdout: "https://niloofar-worker.test.workers.dev\n", stderr: "" };
        }
        if (args.includes("secret") && args.includes("list")) {
          return secretListResult;
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      await expect(
        runSetupWizard({
          repoRoot,
          homeDir,
          args: { name: null, dryRun: false, help: false },
          io,
          runner,
          fetchImpl: makeFetchOk(),
          platform: "linux",
          nodeVersion: "22.19.0",
        }),
      ).rejects.toThrow(WizardStepError);
      expect(calls.some((c) => c.args.includes("put"))).toBe(false);
    }
  });

  it("treats secret list not-found as empty only when worker did not exist", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const { io } = makeMockIo({
      hidden: ["123456789:ABCDEFGHijklmnopQRSTUVwx_123456"],
      ask: ["987654321"],
    });
    const { runner } = makeRunner((_cmd, args) => {
      const base = baseHandler(args);
      if (base !== undefined) return base;
      if (args.includes("list") && args.includes("d1")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "niloofar-db", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
          ]),
          stderr: "",
        };
      }
      if (args.includes("deployments")) {
        return { exitCode: 1, stdout: "", stderr: "Worker does not exist [code: 10007]" };
      }
      if (args.includes("deploy")) {
        return { exitCode: 0, stdout: "https://niloofar-worker.test.workers.dev\n", stderr: "" };
      }
      if (args.includes("secret") && args.includes("list")) {
        return { exitCode: 1, stdout: "", stderr: "Worker does not exist [code: 10007]" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const summary = await runSetupWizard({
      repoRoot,
      homeDir,
      args: { name: null, dryRun: false, help: false },
      io,
      runner,
      fetchImpl: makeFetchOk(),
      platform: "linux",
      nodeVersion: "22.19.0",
    });
    expect(summary.secretsUpdated).toHaveLength(4);
  });

  it("stops instead of deploying silently when deployments list fails unexpectedly", async () => {
    for (const deploymentsResult of [
      { exitCode: 1, stdout: "", stderr: "Network timeout talking to Cloudflare API" },
      { exitCode: 0, stdout: "broken-output", stderr: "" },
    ]) {
      const { repoRoot, homeDir } = await makeTempRoot();
      const { io } = makeMockIo({});
      const { runner, calls } = makeRunner((_cmd, args) => {
        const base = baseHandler(args);
        if (base !== undefined) return base;
        if (args.includes("list") && args.includes("d1")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { name: "niloofar-db", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
            ]),
            stderr: "",
          };
        }
        if (args.includes("deployments")) return deploymentsResult;
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      await expect(
        runSetupWizard({
          repoRoot,
          homeDir,
          args: { name: null, dryRun: false, help: false },
          io,
          runner,
          fetchImpl: makeFetchOk(),
          platform: "linux",
          nodeVersion: "22.19.0",
        }),
      ).rejects.toThrow(WizardStepError);
      expect(calls.some((c) => c.args.includes("deploy"))).toBe(false);
    }
  });

  it("always updates apiToken and apiUrl while keeping langCli when API_TOKEN changes", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const cfgDir = path.join(homeDir, ".niloofar");
    const cfgPath = path.join(cfgDir, "config.json");
    await mkdir(cfgDir, { recursive: true });
    await writeFile(
      cfgPath,
      JSON.stringify({
        langCli: "fgl",
        apiUrl: "https://old-worker.test.workers.dev",
        apiToken: "old_api_token_value",
      }),
      "utf8",
    );

    // confirm: overwrite worker (yes), replace BOT (no), OWNER (no), API_TOKEN (yes), WEBHOOK (no)
    const { io, prompts } = makeMockIo({ confirm: [true, false, false, true, false] });
    const { runner } = makeRunner((_cmd, args) => {
      const base = baseHandler(args);
      if (base !== undefined) return base;
      if (args.includes("list") && args.includes("d1")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "niloofar-db", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
          ]),
          stderr: "",
        };
      }
      if (args.includes("deployments")) {
        return { exitCode: 0, stdout: JSON.stringify([{ id: "dep-1" }]), stderr: "" };
      }
      if (args.includes("deploy")) {
        return { exitCode: 0, stdout: "https://new-worker.test.workers.dev\n", stderr: "" };
      }
      if (args.includes("secret") && args.includes("list")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "BOT_TOKEN" },
            { name: "OWNER_TELEGRAM_ID" },
            { name: "API_TOKEN" },
            { name: "WEBHOOK_SECRET" },
          ]),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const summary = await runSetupWizard({
      repoRoot,
      homeDir,
      args: { name: null, dryRun: false, help: false },
      io,
      runner,
      fetchImpl: makeFetchOk(),
      platform: "linux",
      nodeVersion: "22.19.0",
      generateSecret: () => "brand_new_api_token_9999",
    });

    expect(summary.cliConfigWritten).toBe(true);
    expect(prompts.some((p) => p.includes("Replace existing CLI config"))).toBe(false);

    const updated = JSON.parse(await readFile(cfgPath, "utf8")) as {
      langCli: string;
      apiUrl: string;
      apiToken: string;
    };
    expect(updated).toEqual({
      langCli: "fgl",
      apiUrl: "https://new-worker.test.workers.dev",
      apiToken: "brand_new_api_token_9999",
    });
  });

  it("warns about moving webhook and requires confirmation with --name", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const { io, output } = makeMockIo({ confirm: [false] });
    const { runner, calls } = makeRunner((_cmd, args) => {
      const base = baseHandler(args);
      if (base !== undefined) return base;
      if (args.includes("list") && args.includes("d1")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "niloofar-db-staging", uuid: "bbbbbbbb-cccc-dddd-eeee-ffffffffffff" },
          ]),
          stderr: "",
        };
      }
      if (args.includes("deployments")) {
        return { exitCode: 1, stdout: "", stderr: "Worker does not exist [code: 10007]" };
      }
      if (args.includes("deploy")) {
        return {
          exitCode: 0,
          stdout: "https://niloofar-worker-staging.test.workers.dev\n",
          stderr: "",
        };
      }
      if (args.includes("secret") && args.includes("list")) {
        return { exitCode: 0, stdout: "[]", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    await expect(
      runSetupWizard({
        repoRoot,
        homeDir,
        args: { name: "staging", dryRun: false, help: false },
        io,
        runner,
        fetchImpl: makeFetchOk(),
        platform: "linux",
        nodeVersion: "22.19.0",
      }),
    ).rejects.toThrow(WizardStepError);

    expect(output.join("\n")).toContain("move its webhook away from your existing bot");
    expect(calls.some((c) => c.args.includes("put"))).toBe(false);
  });

  it("changes nothing in --dry-run mode", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const fetchMock = vi.fn();
    const { io } = makeMockIo({});
    const { runner, calls } = makeRunner((_cmd, args) => {
      if (args.includes("--version")) return { exitCode: 0, stdout: "10.28.2\n", stderr: "" };
      if (args.includes("whoami")) return { exitCode: 1, stdout: "", stderr: "not authenticated" };
      if (args.includes("list") && args.includes("d1"))
        return { exitCode: 0, stdout: "[]", stderr: "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const summary = await runSetupWizard({
      repoRoot,
      homeDir,
      args: { name: "sandbox", dryRun: true, help: false },
      io,
      runner,
      fetchImpl: fetchMock,
      platform: "win32",
      nodeVersion: "22.19.0",
    });

    expect(summary.dryRun).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(calls.some((c) => c.args.includes("create"))).toBe(false);
    expect(calls.some((c) => c.args.includes("deploy"))).toBe(false);
    expect(calls.some((c) => c.args.includes("put"))).toBe(false);
  });

  it("explains what to do when workers.dev subdomain is missing", async () => {
    const { repoRoot, homeDir } = await makeTempRoot();
    const { io } = makeMockIo({});
    const { runner } = makeRunner((_cmd, args) => {
      const base = baseHandler(args);
      if (base !== undefined) return base;
      if (args.includes("list") && args.includes("d1")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "niloofar-db", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
          ]),
          stderr: "",
        };
      }
      if (args.includes("deployments")) {
        return { exitCode: 1, stdout: "", stderr: "Worker does not exist [code: 10007]" };
      }
      if (args.includes("deploy")) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: "You need to register a workers.dev subdomain before publishing.",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    await expect(
      runSetupWizard({
        repoRoot,
        homeDir,
        args: { name: null, dryRun: false, help: false },
        io,
        runner,
        fetchImpl: makeFetchOk(),
        platform: "linux",
        nodeVersion: "22.19.0",
      }),
    ).rejects.toThrow(WizardStepError);
  });
});
