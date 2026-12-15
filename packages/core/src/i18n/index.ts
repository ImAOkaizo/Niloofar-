import en from "./en.json" with { type: "json" };
import fa from "./fa.json" with { type: "json" };
import fgl from "./fgl.json" with { type: "json" };
import type { CliLocale, Locale, MessageParams, TgLocale } from "../types.js";

/** Supported terminal locales. */
export const CLI_LOCALES: readonly CliLocale[] = ["en", "fgl"];

/** Supported Telegram locales. */
export const TG_LOCALES: readonly TgLocale[] = ["fa", "en"];

/** All supported locales. */
export const SUPPORTED_LOCALES: readonly Locale[] = ["en", "fgl", "fa"];

/** Canonical message key union derived from the English dictionary. */
export type MessageKey = keyof typeof en;

/** Dictionary mapping message keys to template strings. */
export type LocaleDictionary = Readonly<Record<string, string>>;

const dictionaries: Record<Locale, LocaleDictionary> = {
  en,
  fgl,
  fa,
};

/** Return the raw dictionary for a locale. */
export function getMessages(locale: Locale): LocaleDictionary {
  return dictionaries[locale];
}

/** Check whether a locale defines the given translation key. */
export function hasKey(locale: Locale, key: string): boolean {
  return Object.hasOwn(dictionaries[locale], key);
}

/** Interpolate `{param}` placeholders into a message template. */
export function formatMessage(template: string, params?: MessageParams): string {
  if (params === undefined) {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/** Translate a message key for the given locale with optional parameter interpolation. */
export function t(locale: Locale, key: MessageKey | (string & {}), params?: MessageParams): string {
  const dict = dictionaries[locale];
  const fallback = dictionaries.en;
  const template = dict[key] ?? fallback[key] ?? key;
  return formatMessage(template, params);
}

/** Translator function bound to a specific locale. */
export type Translator = (key: MessageKey | (string & {}), params?: MessageParams) => string;

/** Create a locale-bound translation function. */
export function createTranslator(locale: Locale): Translator {
  return (key, params) => t(locale, key, params);
}
