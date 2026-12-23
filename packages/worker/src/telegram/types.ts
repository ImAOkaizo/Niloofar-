import type { Update } from "grammy/types";

/** Single Telegram inline keyboard button with callback_data (max 64 UTF-8 bytes). */
export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

/** Telegram inline keyboard markup matrix. */
export interface TelegramInlineKeyboard {
  inline_keyboard: TelegramInlineButton[][];
}

/** Telegram BotCommand menu item registered via setMyCommands. */
export interface TelegramBotCommand {
  command: string;
  description: string;
}

/** Sanitized webhook status returned by getWebhookInfo (without secrets). */
export interface TelegramWebhookInfo {
  url: string;
  hasCustomCertificate: boolean;
  pendingUpdateCount: number;
  lastErrorDate?: number;
  lastErrorMessage?: string;
}

/** Minimal injectable Telegram Bot API interface used by handler and setup routes. */
export interface TelegramApi {
  sendMessage(
    chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void>;
  editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, options?: { text?: string }): Promise<void>;
  setWebhook(params: {
    url: string;
    secretToken: string;
    allowedUpdates: readonly string[];
  }): Promise<void>;
  setMyCommands(
    commands: readonly TelegramBotCommand[],
    options?: { languageCode?: string },
  ): Promise<void>;
  getWebhookInfo(): Promise<TelegramWebhookInfo>;
}

/** Minimal user identity shape from Telegram updates. */
export interface TelegramUserLike {
  id: number;
  first_name?: string;
  username?: string;
}

/** Minimal message update shape consumed by the pure bot handler. */
export interface TelegramMessageLike {
  message_id: number;
  chat: { id: number | string };
  from?: TelegramUserLike;
  text?: string;
}

/** Minimal callback query update shape consumed by the pure bot handler. */
export interface TelegramCallbackQueryLike {
  id: string;
  from: TelegramUserLike;
  data?: string;
  message?: {
    message_id: number;
    chat: { id: number | string };
  };
}

/** Update shape accepted by `TelegramBotHandler.handleUpdate` (compatible with grammY `Update`). */
export interface TelegramUpdateLike {
  update_id: number;
  message?: TelegramMessageLike;
  callback_query?: TelegramCallbackQueryLike;
}

/** Adapt a full grammY Update to `TelegramUpdateLike`. */
export function toTelegramUpdateLike(update: Update): TelegramUpdateLike {
  const result: TelegramUpdateLike = { update_id: update.update_id };
  if (update.message !== undefined) {
    result.message = {
      message_id: update.message.message_id,
      chat: { id: update.message.chat.id },
      from: { id: update.message.from.id },
      ...(update.message.text !== undefined ? { text: update.message.text } : {}),
    };
  }
  if (update.callback_query !== undefined) {
    result.callback_query = {
      id: update.callback_query.id,
      from: { id: update.callback_query.from.id },
      ...(update.callback_query.data !== undefined ? { data: update.callback_query.data } : {}),
      ...(update.callback_query.message !== undefined
        ? {
            message: {
              message_id: update.callback_query.message.message_id,
              chat: { id: update.callback_query.message.chat.id },
            },
          }
        : {}),
    };
  }
  return result;
}

/** Stateless multi-step session states persisted in D1 `sessions`. */
export type TelegramSessionState =
  | {
      flow: "set";
      step: "type" | "name" | "date" | "date_custom" | "time" | "time_custom";
      itemType?: "rem";
      name?: string;
      date?: string;
      time?: string;
      pre?: number | null;
    }
  | {
      flow: "edit";
      step: "name" | "date" | "time" | "pre";
      reminderId: number;
    }
  | {
      flow: "del_all";
      step: "confirm1" | "confirm2";
    }
  | {
      flow: "setting_pre";
      step: "custom";
    }
  | {
      flow: "todo_set";
      step: "name" | "date" | "date_custom" | "tasks";
      name?: string;
      dueDate?: string | null;
    }
  | {
      flow: "todo_edit";
      step: "add" | "rename" | "date_custom";
      listId: number;
    }
  | {
      flow: "todo_del_all";
      step: "confirm1" | "confirm2";
    };

/** Result of processing one Telegram update. */
export interface TelegramHandleResult {
  handled: boolean;
  ignored?: boolean;
}
