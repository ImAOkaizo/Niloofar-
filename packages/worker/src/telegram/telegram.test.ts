import { InMemoryStorage, LocalReminderService, type Clock, type Storage } from "@niloofar/core";
import { describe, expect, it, vi } from "vitest";
import { FetchTelegramApi } from "./api.js";
import { TelegramBotHandler } from "./handler.js";
import { buildTelegramCommands, getTelegramStatus, setupTelegramBot } from "./setup.js";
import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramInlineKeyboard,
  TelegramWebhookInfo,
} from "./types.js";

class FakeClock implements Clock {
  private ms: number;

  constructor(iso = "2026-12-10T09:00:00.000Z") {
    this.ms = Date.parse(iso);
  }

  now(): Date {
    return new Date(this.ms);
  }

  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }
}

interface SentMessageRecord {
  kind: "send" | "edit";
  chatId: string | number;
  messageId?: number;
  text: string;
  replyMarkup?: TelegramInlineKeyboard;
}

class MockTelegramApi implements TelegramApi {
  readonly messages: SentMessageRecord[] = [];
  readonly answeredCallbacks: { id: string; text?: string }[] = [];
  readonly webhookCalls: {
    url: string;
    secretToken: string;
    allowedUpdates: readonly string[];
  }[] = [];
  readonly commandCalls: {
    commands: readonly TelegramBotCommand[];
    languageCode?: string;
  }[] = [];

  private assertCallbackLengths(replyMarkup?: TelegramInlineKeyboard): void {
    if (replyMarkup === undefined) {
      return;
    }
    const encoder = new TextEncoder();
    for (const row of replyMarkup.inline_keyboard) {
      for (const btn of row) {
        const bytes = encoder.encode(btn.callback_data).length;
        if (bytes > 64) {
          throw new Error(
            `callback_data exceeds 64 bytes (${String(bytes)}): ${btn.callback_data}`,
          );
        }
      }
    }
  }

  sendMessage(
    chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    this.assertCallbackLengths(options?.replyMarkup);
    this.messages.push({
      kind: "send",
      chatId,
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    this.assertCallbackLengths(options?.replyMarkup);
    this.messages.push({
      kind: "edit",
      chatId,
      messageId,
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  answerCallbackQuery(callbackQueryId: string, options?: { text?: string }): Promise<void> {
    this.answeredCallbacks.push({
      id: callbackQueryId,
      ...(options?.text !== undefined ? { text: options.text } : {}),
    });
    return Promise.resolve();
  }

  setWebhook(params: {
    url: string;
    secretToken: string;
    allowedUpdates: readonly string[];
  }): Promise<void> {
    this.webhookCalls.push(params);
    return Promise.resolve();
  }

  setMyCommands(
    commands: readonly TelegramBotCommand[],
    options?: { languageCode?: string },
  ): Promise<void> {
    this.commandCalls.push({
      commands,
      ...(options?.languageCode !== undefined ? { languageCode: options.languageCode } : {}),
    });
    return Promise.resolve();
  }

  getWebhookInfo(): Promise<TelegramWebhookInfo> {
    return Promise.resolve({
      url: this.webhookCalls.at(-1)?.url ?? "https://worker.example/telegram/webhook",
      hasCustomCertificate: false,
      pendingUpdateCount: 0,
    });
  }
}

const OWNER_ID = "100200300";

function makeMsgUpdate(
  updateId: number,
  text: string,
  fromId = Number(OWNER_ID),
  chatId = Number(OWNER_ID),
) {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      chat: { id: chatId },
      from: { id: fromId },
      text,
    },
  };
}

function makeCallbackUpdate(
  updateId: number,
  data: string,
  messageId = 10,
  fromId = Number(OWNER_ID),
  chatId = Number(OWNER_ID),
) {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${String(updateId)}`,
      from: { id: fromId },
      data,
      message: {
        message_id: messageId,
        chat: { id: chatId },
      },
    },
  };
}

describe("Telegram setup & FetchTelegramApi", () => {
  it("derives fa and en Telegram command menus from CommandRegistry without /exit", async () => {
    const api = new MockTelegramApi();
    const summary = await setupTelegramBot({
      origin: "https://niloofar.workers.dev/",
      webhookSecret: "sec-123",
      api,
    });

    expect(summary.webhookUrl).toBe("https://niloofar.workers.dev/telegram/webhook");
    expect(summary.allowedUpdates).toEqual(["message", "callback_query"]);
    expect(summary.commands.fa.map((c) => c.command)).not.toContain("exit");
    expect(summary.commands.en.map((c) => c.command)).toEqual([
      "set",
      "list",
      "edit",
      "del",
      "done",
      "undone",
      "setting",
      "help",
      "home",
      "start",
    ]);
    expect(buildTelegramCommands("fa").find((c) => c.command === "set")?.description).toBe(
      "ساخت یادآور یا لیست کار",
    );
    expect(api.webhookCalls[0]).toEqual({
      url: "https://niloofar.workers.dev/telegram/webhook",
      secretToken: "sec-123",
      allowedUpdates: ["message", "callback_query"],
    });
    expect(api.commandCalls).toHaveLength(3);
    expect(await getTelegramStatus(api)).toEqual({
      url: "https://niloofar.workers.dev/telegram/webhook",
      hasCustomCertificate: false,
      pendingUpdateCount: 0,
    });
  });

  it("strips botToken from FetchTelegramApi error messages", async () => {
    const fakeSecretToken = "999999:SECRET_BOT_TOKEN_XYZ";
    const api = new FetchTelegramApi(fakeSecretToken, () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ok: false,
            description: `Bad request with ${fakeSecretToken}`,
          }),
          { status: 400 },
        ),
      ),
    );

    await expect(api.getWebhookInfo()).rejects.toThrow(/\[REDACTED\]/);
    await expect(api.getWebhookInfo()).rejects.not.toThrow(fakeSecretToken);
  });

  it("calls global fetch without binding this to FetchTelegramApi when no fetchImpl is passed", async () => {
    const fetchStub = vi.fn(function (this: unknown) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation: function called with incorrect `this` reference");
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              url: "https://worker.example/telegram/webhook",
              has_custom_certificate: false,
              pending_update_count: 1,
            },
          }),
          { status: 200 },
        ),
      );
    });

    vi.stubGlobal("fetch", fetchStub);
    try {
      const api = new FetchTelegramApi("123456:GLOBAL_FETCH_TEST");
      const info = await api.getWebhookInfo();
      expect(info.url).toBe("https://worker.example/telegram/webhook");
      expect(info.pendingUpdateCount).toBe(1);
      expect(fetchStub).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("TelegramBotHandler", () => {
  it("ignores non-owner updates without touching storage or sending replies", async () => {
    const storage = new InMemoryStorage();
    let getAllCalls = 0;
    const spiedStorage: Storage = {
      createReminder: (input, nowIso) => storage.createReminder(input, nowIso),
      listReminders: () => storage.listReminders(),
      getReminder: (id) => storage.getReminder(id),
      updateReminder: (id, patch, nowIso) => storage.updateReminder(id, patch, nowIso),
      deleteReminder: (id) => storage.deleteReminder(id),
      deleteAllReminders: () => storage.deleteAllReminders(),
      deleteRemindersDueBefore: (cutoffIso) => storage.deleteRemindersDueBefore(cutoffIso),
      createTodoList: (input, nowIso) => storage.createTodoList(input, nowIso),
      listTodoLists: () => storage.listTodoLists(),
      getTodoList: (id) => storage.getTodoList(id),
      updateTodoList: (id, patch, nowIso) => storage.updateTodoList(id, patch, nowIso),
      setTodoItemDone: (listId, itemId, done, completedAt, nowIso) =>
        storage.setTodoItemDone(listId, itemId, done, completedAt, nowIso),
      deleteTodoList: (id) => storage.deleteTodoList(id),
      deleteAllTodoLists: () => storage.deleteAllTodoLists(),
      deleteCompletedTodoListsBefore: (cutoffIso) =>
        storage.deleteCompletedTodoListsBefore(cutoffIso),
      getSetting: (key) => storage.getSetting(key),
      setSetting: (key, value) => storage.setSetting(key, value),
      getAllSettings: () => {
        getAllCalls += 1;
        return storage.getAllSettings();
      },
      recordDelivery: (record) => storage.recordDelivery(record),
      listDeliveries: (channel) => storage.listDeliveries(channel),
      hasDelivery: (id, kind, channel) => storage.hasDelivery(id, kind, channel),
      clearDeliveriesForReminder: (id) => storage.clearDeliveriesForReminder(id),
      getSession: (chatId) => storage.getSession(chatId),
      setSession: (session) => storage.setSession(session),
      deleteSession: (chatId) => storage.deleteSession(chatId),
    };

    const api = new MockTelegramApi();
    const handler = new TelegramBotHandler({
      storage: spiedStorage,
      clock: new FakeClock(),
      api,
      ownerTelegramId: OWNER_ID,
    });

    const msgRes = await handler.handleUpdate(makeMsgUpdate(1, "/list", 999999));
    const cbRes = await handler.handleUpdate(makeCallbackUpdate(2, "rem:delall:go", 5, 888888));

    expect(msgRes).toEqual({ handled: false, ignored: true });
    expect(cbRes).toEqual({ handled: false, ignored: true });
    expect(getAllCalls).toBe(0);
    expect(api.messages).toHaveLength(0);
    expect(api.answeredCallbacks).toHaveLength(0);
  });

  it("supports button-driven /set creation in Persian default with Persian display digits", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const api = new MockTelegramApi();
    const handler = new TelegramBotHandler({
      storage,
      clock,
      api,
      ownerTelegramId: OWNER_ID,
    });

    await handler.handleUpdate(makeMsgUpdate(1, "/start"));
    expect(api.messages.at(-1)?.text).toContain("صفحه اصلی");

    await handler.handleUpdate(makeMsgUpdate(2, "/set"));
    expect(api.messages.at(-1)?.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe(
      "set:type:rem",
    );

    await handler.handleUpdate(makeCallbackUpdate(3, "set:type:rem", 2));
    expect(api.messages.at(-1)?.text).toContain("نام یادآور");

    await handler.handleUpdate(makeMsgUpdate(4, "آزمون ریاضی ۲"));
    const dateKb = api.messages.at(-1)?.replyMarkup;
    expect(dateKb?.inline_keyboard[0]?.[1]?.callback_data).toBe("set:date:1");

    await handler.handleUpdate(makeCallbackUpdate(5, "set:date:1", 4));
    const timeKb = api.messages.at(-1)?.replyMarkup;
    expect(timeKb?.inline_keyboard[1]?.[0]?.text).toBe("۱۸:۰۰");
    expect(timeKb?.inline_keyboard[1]?.[0]?.callback_data).toBe("set:time:1800");

    await handler.handleUpdate(makeCallbackUpdate(6, "set:time:1800", 4));
    const createdCard = api.messages.at(-1);
    expect(createdCard?.text).toContain("یادآور ساخته شد");
    expect(createdCard?.text).toContain("آزمون ریاضی ۲");
    expect(createdCard?.text).toContain("#۱");
    expect(createdCard?.replyMarkup?.inline_keyboard[0]?.map((b) => b.callback_data)).toEqual([
      "rem:ed:1",
      "rem:del:1",
    ]);

    const stored = await storage.listReminders();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.name).toBe("آزمون ریاضی ۲");
    // 2026-12-11 (tomorrow) at 18:00 Asia/Tehran (+03:30) = 14:30 UTC
    expect(stored[0]?.dueAt).toBe("2026-12-11T14:30:00.000Z");
  });

  it("runs /list, detail card, single-field edit (preserving/clearing deliveries), and /del confirmation", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const service = new LocalReminderService(storage, clock);
    await service.create({ name: "Call doctor", dueAt: "2026-12-15T14:30:00.000Z", leadMin: 15 });
    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:15:00.000Z",
    });

    const api = new MockTelegramApi();
    const handler = new TelegramBotHandler({
      storage,
      clock,
      api,
      ownerTelegramId: OWNER_ID,
    });

    await handler.handleUpdate(makeMsgUpdate(1, "/setting lang.tg en"));
    expect(api.messages.at(-1)?.text).toContain("Language updated to English");

    await handler.handleUpdate(makeMsgUpdate(2, "/list"));
    const listKb = api.messages.at(-1)?.replyMarkup;
    expect(listKb?.inline_keyboard[0]?.[0]?.callback_data).toBe("rem:det:1");
    expect(listKb?.inline_keyboard[1]?.[0]?.callback_data).toBe("rem:delall:1");

    await handler.handleUpdate(makeCallbackUpdate(3, "rem:det:1", 2));
    expect(api.messages.at(-1)?.text).toContain("Call doctor");

    // Edit only name -> delivery record must stay intact.
    await handler.handleUpdate(makeCallbackUpdate(4, "rem:ed:1", 2));
    await handler.handleUpdate(makeCallbackUpdate(5, "rem:ef:1:n", 2));
    await handler.handleUpdate(makeMsgUpdate(6, "Call Dr. Mina"));

    const afterName = await storage.getReminder(1);
    expect(afterName?.name).toBe("Call Dr. Mina");
    expect(afterName?.dueAt).toBe("2026-12-15T14:30:00.000Z");
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(true);

    // Edit time -> delivery record must clear while keeping name.
    await handler.handleUpdate(makeCallbackUpdate(7, "rem:ef:1:t", 6));
    await handler.handleUpdate(makeMsgUpdate(8, "19:00"));
    const afterTime = await storage.getReminder(1);
    expect(afterTime?.name).toBe("Call Dr. Mina");
    expect(afterTime?.dueAt).toBe("2026-12-15T15:30:00.000Z");
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);

    // /del rem alone must never delete anything.
    await handler.handleUpdate(makeMsgUpdate(9, "/del rem"));
    expect(await storage.listReminders()).toHaveLength(1);
    expect(api.messages.at(-1)?.text).toContain("Which reminder");

    // Delete single item via confirmation button.
    await handler.handleUpdate(makeCallbackUpdate(10, "rem:del:1", 9));
    expect(await storage.listReminders()).toHaveLength(1);
    await handler.handleUpdate(makeCallbackUpdate(11, "rem:delc:1", 9));
    expect(await storage.listReminders()).toHaveLength(0);
    expect(api.messages.at(-1)?.text).toContain("Reminder #1 deleted");
  });

  it("enforces double confirmation for delete all, typed flags, and 15-min session expiry", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const api = new MockTelegramApi();
    const handler = new TelegramBotHandler({
      storage,
      clock,
      api,
      ownerTelegramId: OWNER_ID,
    });

    // Typed flags work identically to CLI (Jalali 1405 09 24 18:00 = 2026-12-15T14:30:00Z).
    await handler.handleUpdate(
      makeMsgUpdate(1, '/set rem -name "azmon fizik" -date 1405 09 24 -time 18:00 -pre 15'),
    );
    await handler.handleUpdate(
      makeMsgUpdate(2, '/set rem -name "task two" -date 1405 09 25 -time 10:00'),
    );
    expect(await storage.listReminders()).toHaveLength(2);

    // /help excludes /exit and /exit is rejected as unknown command.
    await handler.handleUpdate(makeMsgUpdate(3, "/help"));
    expect(api.messages.at(-1)?.text).not.toContain("/exit");
    await handler.handleUpdate(makeMsgUpdate(4, "/exit"));
    expect(api.messages.at(-1)?.text).toContain("/exit");

    // Settings menu buttons switch language & pre cleanly.
    await handler.handleUpdate(makeMsgUpdate(5, "/setting"));
    await handler.handleUpdate(makeCallbackUpdate(6, "cfg:lang", 5));
    await handler.handleUpdate(makeCallbackUpdate(7, "cfg:lang:en", 5));
    expect(await storage.getSetting("lang.tg")).toBe("en");
    await handler.handleUpdate(makeCallbackUpdate(8, "cfg:pre", 5));
    await handler.handleUpdate(makeCallbackUpdate(9, "cfg:pre:15", 5));
    expect(await storage.getSetting("pre")).toBe("15");

    // Delete all requires step 1 -> step 2 -> final go.
    await handler.handleUpdate(makeMsgUpdate(10, "/del rem all"));
    expect(await storage.listReminders()).toHaveLength(2);
    await handler.handleUpdate(makeCallbackUpdate(11, "rem:delall:2", 10));
    expect(await storage.listReminders()).toHaveLength(2);
    await handler.handleUpdate(makeCallbackUpdate(12, "rem:delall:go", 10));
    expect(await storage.listReminders()).toHaveLength(0);
    expect(api.messages.at(-1)?.text).toContain("Deleted 2 reminder(s)");

    // Session expiry after > 15 minutes during /set.
    await handler.handleUpdate(makeMsgUpdate(13, "/set rem"));
    clock.advanceMinutes(16);
    await handler.handleUpdate(makeMsgUpdate(14, "late name"));
    expect(api.messages.at(-1)?.text).toContain("expired");
    expect(await storage.listReminders()).toHaveLength(0);
  });
});
