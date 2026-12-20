import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InMemoryStorage, LocalReminderService, type Clock, type Storage } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { CliApp } from "./app.js";
import { FileConfigStore, InMemoryConfigStore, type ConfigStore } from "./config.js";
import type { CliIo } from "./io.js";
import { DevFileStorage } from "./storage/devFile.js";

class FakeClock implements Clock {
  private current: Date;

  constructor(iso = "2026-12-10T09:00:00.000Z") {
    this.current = new Date(iso);
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  setNow(iso: string): void {
    this.current = new Date(iso);
  }
}

class FakeCliIo implements CliIo {
  readonly lines: string[] = [];
  readonly prompts: string[] = [];
  private readonly inputs: (string | null)[];

  constructor(inputs: readonly (string | null)[]) {
    this.inputs = [...inputs];
  }

  print(line: string): void {
    this.lines.push(line);
  }

  ask(prompt: string): Promise<string | null> {
    this.prompts.push(prompt);
    if (this.inputs.length === 0) {
      return Promise.resolve(null);
    }
    const next = this.inputs.shift();
    return Promise.resolve(next === undefined ? null : next);
  }

  output(): string {
    return this.lines.join("\n");
  }
}

function createHarness(
  inputs: readonly (string | null)[],
  options: {
    storage?: Storage;
    configStore?: ConfigStore;
    clock?: FakeClock;
    ascii?: boolean;
  } = {},
): {
  app: CliApp;
  io: FakeCliIo;
  storage: Storage;
  configStore: ConfigStore;
  clock: FakeClock;
  service: LocalReminderService;
} {
  const storage = options.storage ?? new InMemoryStorage();
  const clock = options.clock ?? new FakeClock();
  const configStore = options.configStore ?? new InMemoryConfigStore();
  const service = new LocalReminderService(storage, clock);
  const io = new FakeCliIo(inputs);
  const app = new CliApp({
    service,
    storage,
    clock,
    configStore,
    io,
    ...(options.ascii !== undefined ? { ascii: options.ascii } : {}),
  });
  return { app, io, storage, configStore, clock, service };
}

describe("CliApp", () => {
  it("runs the PLAN.md §5 reference session in fgl and skips language prompt on next launch", async () => {
    const configStore = new InMemoryConfigStore();
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");

    const firstRun = createHarness(
      [
        "2",
        "/setting",
        "2",
        "15",
        '/set rem -date 1405 09 24 -time 18:00 -name "azmon fizik"',
        "/list rem",
        "/del rem 1",
        "y",
        "/exit",
      ],
      { storage, configStore, clock },
    );

    await firstRun.app.run();
    const out = firstRun.io.output();

    expect(out).toContain("Choose language: 1) en  2) fgl");
    expect(out).toContain("Salam! Man Niloofar hastam.");
    expect(out).toContain("Baraye didan-e dastoor-ha /help bezan.");
    expect(out).toContain("── Tanzimat ──────────────────────────");
    expect(out).toContain("1) Zaban ............ fgl");
    expect(out).toContain("2) Pish-yaadavari ... 30 daghighe");
    expect(out).toContain("3) Taghvim .......... Shamsi");
    expect(out).toContain("4) Mantaghe-ye zamani  Asia/Tehran");
    expect(out).toContain("5) Kanal-e e'lan .... Windows + Telegram");
    expect(out).toContain("✔ Pish-yaadavari shod 15 daghighe.");
    expect(out).toContain("✔ Yaadavar sakhte shod:");
    expect(out).toContain("#1  azmon fizik");
    expect(out).toContain("24 Azar 1405 - 18:00");
    expect(out).toContain("E'lan: 17:45 va 18:00");
    expect(out).toMatch(/#\s+Esm\s+Tarikh\s+Saat/);
    expect(out).toMatch(/1\s+azmon fizik\s+24 Azar 1405\s+18:00/);
    expect(out).toContain("Yaadavar #1 (azmon fizik) hazf shavad? (y/n)");
    expect(out).toContain("✔ Yaadavar #1 hazf shod.");
    expect(out).toContain("Khodahafez!");

    const savedConfig = await configStore.load();
    expect(savedConfig.langCli).toBe("fgl");
    expect(
      firstRun.io.lines.filter((line) => line.includes("Salam! Man Niloofar hastam.")),
    ).toHaveLength(1);

    const secondRun = createHarness(["/list rem", "/exit"], { storage, configStore, clock });
    await secondRun.app.run();
    const secondOut = secondRun.io.output();
    expect(secondOut).not.toContain("Choose language");
    expect(secondOut).toContain("Salam! Man Niloofar hastam.");
    expect(secondOut).toContain("Baraye didan-e dastoor-ha /help bezan.");
    expect(secondOut).toContain("Hich yaadavar-e baz-i nist.");
  });

  it("runs equivalent workflow in English and supports quick /setting commands", async () => {
    const { app, io } = createHarness([
      "1",
      "/setting pre 15",
      "/setting calendar gregorian",
      "/setting channels windows",
      '/set rem -date 2026-12-15 -time 18:00 -name "Physics exam"',
      "/list rem",
      "/del rem 1",
      "y",
      "/exit",
    ]);

    await app.run();
    const out = io.output();

    expect(out).toContain("Hello! I am Niloofar.");
    expect(out).toContain("✔ Pre-reminder set to 15 minutes.");
    expect(out).toContain("✔ Calendar updated to Gregorian.");
    expect(out).toContain("✔ Notification channels updated to Windows.");
    expect(out).toContain("✔ Reminder created:");
    expect(out).toContain("#1  Physics exam");
    expect(out).toContain("15 Dec 2026 - 18:00");
    expect(out).toContain("Notify: 17:45 and 18:00");
    expect(out).toContain("✔ Reminder #1 deleted.");
    expect(out).toContain("Goodbye!");
  });

  it("supports guided /set rem for missing fields and omits past or zero pre notification", async () => {
    const clock = new FakeClock("2026-12-15T14:20:00.000Z"); // 17:50 Asia/Tehran
    const configStore = new InMemoryConfigStore({ langCli: "en" });
    const { app, io } = createHarness(
      [
        "/set rem",
        "Doctor visit",
        "1405 09 24",
        "18:00", // pre (17:30) is already <= 17:50 now
        '/set rem -name "Zero lead" -date 1405 09 25 -time 09:00 -pre 0',
        "/exit",
      ],
      { clock, configStore },
    );

    await app.run();
    const out = io.output();

    expect(out).toContain("Enter reminder name:");
    expect(out).toContain("Enter date (Jalali):");
    expect(out).toContain("Enter time (HH:MM):");
    expect(out).toContain("Notify: 18:00");
    expect(out).not.toContain("17:30 and 18:00");
    expect(out).toContain("Notify: 09:00");
  });

  it("edits only the chosen field in both flag mode and guided mode", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const configStore = new InMemoryConfigStore({ langCli: "en" });
    const { app, service, io } = createHarness(
      [
        '/set rem -name "Physics" -date 1405 09 24 -time 18:00 -pre 20',
        '/edit rem 1 -name "Math"',
        "/edit rem 1",
        "3",
        "19:30",
        "/exit",
      ],
      { storage, clock, configStore },
    );

    await app.run();
    const out = io.output();

    expect(out).toContain("Which field do you want to edit?");
    expect(out).toContain("1) Name");
    expect(out).toContain("3) Time");

    const rem = await service.get(1);
    expect(rem.ok).toBe(true);
    if (rem.ok) {
      expect(rem.data.name).toBe("Math");
      expect(rem.data.leadMin).toBe(20);
      expect(rem.data.dueAt).toBe("2026-12-15T16:00:00.000Z");
    }
  });

  it("never deletes on /del rem alone and requires exact confirmation word for /del rem all", async () => {
    const configStore = new InMemoryConfigStore({ langCli: "fgl" });
    const storage = new InMemoryStorage();
    const { app, io, service } = createHarness(
      [
        '/set rem -name "First" -date 1405 09 24 -time 18:00',
        '/set rem -name "Second" -date 1405 09 25 -time 19:00',
        "/del rem",
        "0",
        "/del rem all",
        "hazf", // wrong case -> must cancel
        "/del rem all",
        "HAZF",
        "/exit",
      ],
      { storage, configStore },
    );

    await app.run();
    const out = io.output();

    expect(out).toContain("Kodoom yaadavar hazf shavad?");
    expect(out).toContain("Laghv shod.");
    expect(out).toContain("Baraye hazf-e HAME-ye yaadavar-ha kalame-ye HAZF ra benevis:");
    expect(out).toContain("✔ 2 yaadavar hazf shod.");

    const remaining = await service.list();
    expect(remaining.ok).toBe(true);
    if (remaining.ok) {
      expect(remaining.data).toHaveLength(0);
    }
  });

  it("switches language immediately when changed in /setting and renders /help from registry without /start", async () => {
    const configStore = new InMemoryConfigStore({ langCli: "en" });
    const { app, io } = createHarness(["/help", "/setting lang fgl", "/help", "/exit"], {
      configStore,
      ascii: true,
    });

    await app.run();
    const out = io.output();

    expect(out).toContain("Available commands:");
    expect(out).toContain("[ok] Zaban shod fgl.");
    expect(out).toContain("Dastoor-ha:");
    expect(out).toContain("/exit");
    expect(out).not.toContain("/start");
    expect(out).not.toContain("✔");
    expect(out).not.toContain("─");
  });
});

describe("FileConfigStore and DevFileStorage (DEV-ONLY)", () => {
  it("persists CLI language config and reminder numbering across instances", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "niloofar-cli-test-"));
    try {
      const configPath = path.join(tmpDir, "config.json");
      const dataPath = path.join(tmpDir, "dev-data.json");

      const config1 = new FileConfigStore(configPath);
      expect(await config1.load()).toEqual({});
      await config1.save({ langCli: "fgl" });

      const config2 = new FileConfigStore(configPath);
      expect(await config2.load()).toEqual({ langCli: "fgl" });

      const store1 = new DevFileStorage(dataPath);
      const created1 = await store1.createReminder(
        { name: "First", dueAt: "2026-12-15T14:30:00.000Z", leadMin: null },
        "2026-12-10T09:00:00.000Z",
      );
      expect(created1.id).toBe(1);
      const kept = await store1.createReminder(
        { name: "Kept", dueAt: "2026-12-15T15:30:00.000Z", leadMin: null },
        "2026-12-10T09:02:00.000Z",
      );
      expect(kept.id).toBe(2);
      expect(await store1.deleteReminder(1)).toBe(true);

      const store2 = new DevFileStorage(dataPath);
      const created2 = await store2.createReminder(
        { name: "Second", dueAt: "2026-12-16T14:30:00.000Z", leadMin: 15 },
        "2026-12-10T09:05:00.000Z",
      );
      expect(created2.id).toBe(3);

      // Deleting everything restarts numbering at 1, and that also persists across instances.
      await store2.deleteAllReminders();
      const store3 = new DevFileStorage(dataPath);
      const created3 = await store3.createReminder(
        { name: "Third", dueAt: "2026-12-17T14:30:00.000Z", leadMin: null },
        "2026-12-10T09:10:00.000Z",
      );
      expect(created3.id).toBe(1);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
