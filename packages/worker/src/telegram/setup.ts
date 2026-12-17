import {
  CommandRegistry,
  createDefaultCommandRegistry,
  t,
  type TgLocale,
} from "@niloofar/core";
import type { TelegramApi, TelegramBotCommand, TelegramWebhookInfo } from "./types.js";

/** Result returned by `POST /api/telegram/setup` without any secrets. */
export interface TelegramSetupSummary {
  webhookUrl: string;
  allowedUpdates: readonly ["message", "callback_query"];
  commands: {
    fa: TelegramBotCommand[];
    en: TelegramBotCommand[];
  };
}

/** Build a CommandRegistry filtered exclusively to the `telegram` surface (excludes `/exit`). */
export function createTelegramCommandRegistry(
  baseRegistry: CommandRegistry = createDefaultCommandRegistry(),
): CommandRegistry {
  const tgRegistry = new CommandRegistry();
  for (const cmd of baseRegistry.listForSurface("telegram")) {
    tgRegistry.register(cmd);
  }
  return tgRegistry;
}

/** Derive localized Telegram command menu entries from the core command registry. */
export function buildTelegramCommands(
  locale: TgLocale,
  registry: CommandRegistry = createTelegramCommandRegistry(),
): TelegramBotCommand[] {
  return registry.listForSurface("telegram").map((cmd) => ({
    command: cmd.name.toLowerCase(),
    description: t(locale, cmd.descriptionKey),
  }));
}

/** Register webhook and fa/en command menus on Telegram from the Worker side. */
export async function setupTelegramBot(params: {
  origin: string;
  webhookSecret: string;
  api: TelegramApi;
  registry?: CommandRegistry;
}): Promise<TelegramSetupSummary> {
  const cleanOrigin = params.origin.replace(/\/+$/, "");
  const webhookUrl = `${cleanOrigin}/telegram/webhook`;
  const allowedUpdates = ["message", "callback_query"] as const;

  const tgRegistry = createTelegramCommandRegistry(params.registry);
  const faCommands = buildTelegramCommands("fa", tgRegistry);
  const enCommands = buildTelegramCommands("en", tgRegistry);

  await params.api.setWebhook({
    url: webhookUrl,
    secretToken: params.webhookSecret,
    allowedUpdates,
  });

  // Register default fallback + localized Persian and English command menus.
  await params.api.setMyCommands(faCommands);
  await params.api.setMyCommands(faCommands, { languageCode: "fa" });
  await params.api.setMyCommands(enCommands, { languageCode: "en" });

  return {
    webhookUrl,
    allowedUpdates,
    commands: {
      fa: faCommands,
      en: enCommands,
    },
  };
}

/** Query current Telegram webhook status without exposing any secret tokens. */
export async function getTelegramStatus(api: TelegramApi): Promise<TelegramWebhookInfo> {
  return api.getWebhookInfo();
}
