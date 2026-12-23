import { InMemoryStorage, LocalReminderService, type Clock } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { formatTelegramHome } from "./home.js";
import { TelegramBotHandler } from "./handler.js";
import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramInlineKeyboard,
  TelegramWebhookInfo,
} from "./types.js";

const OWNER_ID = "100200300";

class RecordingApi implements TelegramApi {
  readonly sent: { text: string; replyMarkup?: TelegramInlineKeyboard }[] = [];

  sendMessage(
    _chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    this.sent.push({
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  editMessageText(): Promise<void> {
    return Promise.resolve();
  }

  answerCallbackQuery(): Promise<void> {
    return Promise.resolve();
  }

  setWebhook(): Promise<void> {
    return Promise.resolve();
  }

  setMyCommands(_commands: readonly TelegramBotCommand[]): Promise<void> {
    return Promise.resolve();
  }

  getWebhookInfo(): Promise<TelegramWebhookInfo> {
    return Promise.resolve({ url: "", hasCustomCertificate: false, pendingUpdateCount: 0 });
  }
}

function message(updateId: number, text: string) {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      chat: { id: Number(OWNER_ID) },
      from: { id: Number(OWNER_ID) },
      text,
    },
  };
}

describe("Telegram home screen", () => {
  it("renders the date, the pending count and the next reminder", () => {
    const text = formatTelegramHome({
      settings: { lang: "en", pre: 30, calendar: "gregorian", tz: "UTC", channels: ["telegram"] },
      now: new Date("2026-12-20T09:00:00.000Z"),
      reminders: [
        {
          id: 1,
          name: "azmon fizik",
          dueAt: "2026-12-20T18:00:00.000Z",
          leadMin: null,
          createdAt: "2026-12-19T09:00:00.000Z",
          updatedAt: "2026-12-19T09:00:00.000Z",
        },
      ],
    });
    expect(text).toContain("Home");
    expect(text).toContain("20 Dec 2026");
    expect(text).toContain("1 pending");
    expect(text).toContain("azmon fizik");
    expect(text).toContain("18:00");
  });

  it("says nothing is scheduled when there are no pending reminders", () => {
    const text = formatTelegramHome({
      settings: { lang: "en", pre: 30, calendar: "gregorian", tz: "UTC", channels: ["telegram"] },
      now: new Date("2026-12-20T09:00:00.000Z"),
      reminders: [],
    });
    expect(text).toContain("0 pending");
    expect(text).toContain("Nothing scheduled");
  });

  it("opens the same home screen for /home and /start", async () => {
    const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.tg", "en");
    await storage.setSetting("calendar", "gregorian");
    await storage.setSetting("tz", "UTC");
    await new LocalReminderService(storage, clock).create({
      name: "azmon fizik",
      dueAt: "2026-12-20T18:00:00.000Z",
    });

    const api = new RecordingApi();
    const handler = new TelegramBotHandler({ storage, clock, api, ownerTelegramId: OWNER_ID });
    await handler.handleUpdate(message(1, "/home"));
    await handler.handleUpdate(message(2, "/start"));

    expect(api.sent).toHaveLength(2);
    expect(api.sent[1]?.text).toBe(api.sent[0]?.text);
    expect(api.sent[0]?.text).toContain("1 pending");
    expect(api.sent[0]?.text).toContain("azmon fizik");
    expect(api.sent[0]?.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe("set:type:rem");
    expect(api.sent[0]?.text).not.toContain("open lists");
  });

  it("shows open todo summary on /home and hides it when all lists are done", () => {
    const base = {
      settings: {
        lang: "en" as const,
        pre: 30,
        calendar: "gregorian" as const,
        tz: "UTC",
        channels: ["telegram" as const],
      },
      now: new Date("2026-12-20T09:00:00.000Z"),
      reminders: [],
    };
    const withOpen = formatTelegramHome({
      ...base,
      todoLists: [
        {
          id: 1,
          name: "a",
          dueDate: null,
          completedAt: null,
          createdAt: "2026-12-20T09:00:00.000Z",
          updatedAt: "2026-12-20T09:00:00.000Z",
          items: [
            {
              id: 1,
              listId: 1,
              text: "x",
              done: true,
              createdAt: "2026-12-20T09:00:00.000Z",
              updatedAt: "2026-12-20T09:00:00.000Z",
            },
            {
              id: 2,
              listId: 1,
              text: "y",
              done: false,
              createdAt: "2026-12-20T09:00:00.000Z",
              updatedAt: "2026-12-20T09:00:00.000Z",
            },
          ],
        },
      ],
    });
    expect(withOpen).toContain("1 open lists");
    expect(withOpen).toContain("1/2 done");

    const onlyDone = formatTelegramHome({
      ...base,
      todoLists: [
        {
          id: 1,
          name: "a",
          dueDate: null,
          completedAt: "2026-12-20T09:00:00.000Z",
          createdAt: "2026-12-20T09:00:00.000Z",
          updatedAt: "2026-12-20T09:00:00.000Z",
          items: [
            {
              id: 1,
              listId: 1,
              text: "x",
              done: true,
              createdAt: "2026-12-20T09:00:00.000Z",
              updatedAt: "2026-12-20T09:00:00.000Z",
            },
          ],
        },
      ],
    });
    expect(onlyDone).not.toContain("open lists");
  });
});
