import { InMemoryStorage, type Clock } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { TelegramBotHandler } from "./handler.js";
import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramInlineKeyboard,
  TelegramUpdateLike,
  TelegramWebhookInfo,
} from "./types.js";

const OWNER_ID = "100200300";

function assertCallbacksUnder64Bytes(kb?: TelegramInlineKeyboard): void {
  for (const row of kb?.inline_keyboard ?? []) {
    for (const btn of row) {
      expect(Buffer.byteLength(btn.callback_data, "utf8"), btn.callback_data).toBeLessThan(64);
    }
  }
}

class MockApi implements TelegramApi {
  readonly messages: { text: string; replyMarkup?: TelegramInlineKeyboard }[] = [];

  sendMessage(
    _chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    assertCallbacksUnder64Bytes(options?.replyMarkup);
    this.messages.push({
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  editMessageText(
    _chatId: string | number,
    _messageId: number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    assertCallbacksUnder64Bytes(options?.replyMarkup);
    this.messages.push({
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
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

function msg(id: number, text: string): TelegramUpdateLike {
  return {
    update_id: id,
    message: {
      message_id: id,
      chat: { id: Number(OWNER_ID) },
      from: { id: Number(OWNER_ID) },
      text,
    },
  };
}

function cb(id: number, data: string): TelegramUpdateLike {
  return {
    update_id: id,
    callback_query: {
      id: `cb-${String(id)}`,
      from: { id: Number(OWNER_ID) },
      data,
      message: { message_id: 1, chat: { id: Number(OWNER_ID) } },
    },
  };
}

describe("Telegram todo flows", () => {
  it("runs create -> paginated card -> toggle -> add -> rename -> clear date -> delete", async () => {
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.tg", "en");
    const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };
    const api = new MockApi();
    const handler = new TelegramBotHandler({ storage, clock, api, ownerTelegramId: OWNER_ID });

    await handler.handleUpdate(msg(1, "/set"));
    expect(
      api.messages
        .at(-1)
        ?.replyMarkup?.inline_keyboard[0]?.some((b) => b.callback_data === "set:type:todo"),
    ).toBe(true);

    await handler.handleUpdate(cb(2, "set:type:todo"));
    await handler.handleUpdate(msg(3, "Groceries"));
    await handler.handleUpdate(cb(4, "td:sd:1"));

    const twelve = Array.from({ length: 12 }, (_, i) => `item ${String(i + 1)}`).join("\n");
    await handler.handleUpdate(msg(5, twelve));

    const card = api.messages.at(-1);
    expect(card?.text).toContain("Groceries (0/12)");
    // First page has 10 numbered toggles in rows of 5 + Next button.
    expect(card?.replyMarkup?.inline_keyboard[0]).toHaveLength(5);
    expect(card?.replyMarkup?.inline_keyboard[1]).toHaveLength(5);
    expect(card?.replyMarkup?.inline_keyboard[2]?.[0]?.callback_data).toBe("td:pg:1:1");

    await handler.handleUpdate(cb(6, "td:tg:1:1:0"));
    expect(api.messages.at(-1)?.text).toContain("Groceries (1/12)");

    await handler.handleUpdate(cb(7, "td:pg:1:1"));
    expect(api.messages.at(-1)?.replyMarkup?.inline_keyboard[0]).toHaveLength(2);

    await handler.handleUpdate(cb(8, "td:a:1"));
    await handler.handleUpdate(msg(9, "extra"));
    expect(api.messages.at(-1)?.text).toContain("Groceries (1/13)");

    await handler.handleUpdate(cb(10, "td:rn:1"));
    await handler.handleUpdate(msg(11, "Renamed"));
    expect(api.messages.at(-1)?.text).toContain("Renamed (1/13)");

    await handler.handleUpdate(cb(12, "td:dt:1"));
    await handler.handleUpdate(cb(13, "td:dn:1"));
    expect((await storage.getTodoList(1))?.dueDate).toBeNull();

    await handler.handleUpdate(cb(14, "td:del:1"));
    await handler.handleUpdate(cb(15, "td:dy:1"));
    expect(await storage.listTodoLists()).toHaveLength(0);
  });

  it("supports typed /list todo, /done todo, /undone todo, and double-confirm delete all", async () => {
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.tg", "en");
    const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };
    const api = new MockApi();
    const handler = new TelegramBotHandler({ storage, clock, api, ownerTelegramId: OWNER_ID });

    await handler.handleUpdate(msg(1, '/set todo -name "List A" -date none -tasks "t1 # t2"'));
    await handler.handleUpdate(msg(2, "/list todo"));
    expect(api.messages.at(-1)?.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe(
      "td:o:1:0",
    );

    await handler.handleUpdate(msg(3, "/done todo 1 1"));
    expect(api.messages.at(-1)?.text).toContain("(1/2)");

    await handler.handleUpdate(msg(4, "/undone todo 1 1"));
    expect(api.messages.at(-1)?.text).toContain("(0/2)");

    await handler.handleUpdate(msg(5, "/del todo all"));
    await handler.handleUpdate(cb(6, "td:da2"));
    await handler.handleUpdate(cb(7, "td:day"));
    expect(await storage.listTodoLists()).toHaveLength(0);
  });
});
