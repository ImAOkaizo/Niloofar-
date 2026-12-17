import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramInlineKeyboard,
  TelegramWebhookInfo,
} from "./types.js";

interface TelegramApiEnvelope<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

interface RawWebhookInfo {
  url?: string;
  has_custom_certificate?: boolean;
  pending_update_count?: number;
  last_error_date?: number;
  last_error_message?: string;
}

/** Fetch-based Telegram Bot API client that never leaks `botToken` in thrown errors. */
export class FetchTelegramApi implements TelegramApi {
  constructor(
    private readonly botToken: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private sanitizeMessage(text: string): string {
    return this.botToken.length > 0 ? text.split(this.botToken).join("[REDACTED]") : text;
  }

  private async call<T>(method: string, payload: Record<string, unknown> = {}): Promise<T> {
    const endpoint = `https://api.telegram.org/bot${this.botToken}/${method}`;
    let res: Response | null = null;
    let networkReason = "network error";
    try {
      res = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      if (error instanceof Error) {
        networkReason = this.sanitizeMessage(error.message);
      }
    }
    if (res === null) {
      throw new Error(`Telegram API ${method} request failed: ${networkReason}`);
    }

    let parsed: TelegramApiEnvelope<T>;
    try {
      parsed = (await res.json()) as TelegramApiEnvelope<T>;
    } catch (jsonError) {
      throw new Error(`Telegram API ${method} failed with status ${String(res.status)}`, {
        cause: jsonError,
      });
    }

    if (!res.ok || !parsed.ok || parsed.result === undefined) {
      const description =
        parsed.description !== undefined ? `: ${this.sanitizeMessage(parsed.description)}` : "";
      throw new Error(
        `Telegram API ${method} failed with status ${String(res.status)}${description}`,
      );
    }

    return parsed.result;
  }

  /** Send a text message with optional inline keyboard. */
  async sendMessage(
    chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    await this.call<unknown>("sendMessage", {
      chat_id: chatId,
      text,
      ...(options?.replyMarkup !== undefined ? { reply_markup: options.replyMarkup } : {}),
    });
  }

  /** Edit an existing message text and optional inline keyboard. */
  async editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    await this.call<unknown>("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...(options?.replyMarkup !== undefined ? { reply_markup: options.replyMarkup } : {}),
    });
  }

  /** Acknowledge an inline button callback query. */
  async answerCallbackQuery(callbackQueryId: string, options?: { text?: string }): Promise<void> {
    await this.call<unknown>("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(options?.text !== undefined ? { text: options.text } : {}),
    });
  }

  /** Register Telegram webhook URL, secret token, and allowed update types. */
  async setWebhook(params: {
    url: string;
    secretToken: string;
    allowedUpdates: readonly string[];
  }): Promise<void> {
    await this.call<unknown>("setWebhook", {
      url: params.url,
      secret_token: params.secretToken,
      allowed_updates: [...params.allowedUpdates],
    });
  }

  /** Register localized Telegram slash command menu entries. */
  async setMyCommands(
    commands: readonly TelegramBotCommand[],
    options?: { languageCode?: string },
  ): Promise<void> {
    await this.call<unknown>("setMyCommands", {
      commands: commands.map((cmd) => ({ command: cmd.command, description: cmd.description })),
      ...(options?.languageCode !== undefined ? { language_code: options.languageCode } : {}),
    });
  }

  /** Fetch Telegram webhook registration info without exposing secrets. */
  async getWebhookInfo(): Promise<TelegramWebhookInfo> {
    const raw = await this.call<RawWebhookInfo>("getWebhookInfo");
    return {
      url: raw.url ?? "",
      hasCustomCertificate: Boolean(raw.has_custom_certificate),
      pendingUpdateCount: raw.pending_update_count ?? 0,
      ...(raw.last_error_date !== undefined ? { lastErrorDate: raw.last_error_date } : {}),
      ...(raw.last_error_message !== undefined
        ? { lastErrorMessage: this.sanitizeMessage(raw.last_error_message) }
        : {}),
    };
  }
}
