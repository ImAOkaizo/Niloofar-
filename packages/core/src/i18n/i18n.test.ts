import { describe, expect, it } from "vitest";
import en from "./en.json" with { type: "json" };
import fa from "./fa.json" with { type: "json" };
import fgl from "./fgl.json" with { type: "json" };
import { createTranslator, formatMessage, getMessages, hasKey, t } from "./index.js";

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

function keysForCli(dict: Record<string, string>): string[] {
  return Object.keys(dict)
    .filter((key) => !key.startsWith("tg."))
    .sort();
}

function keysForTg(dict: Record<string, string>): string[] {
  return Object.keys(dict)
    .filter((key) => !key.startsWith("cli."))
    .sort();
}

function sharedKeys(dict: Record<string, string>): string[] {
  return Object.keys(dict)
    .filter((key) => !key.startsWith("cli.") && !key.startsWith("tg."))
    .sort();
}

describe("i18n locale parity", () => {
  it("defines identical CLI keys across en and fgl", () => {
    expect(keysForCli(fgl)).toEqual(keysForCli(en));
  });

  it("defines identical Telegram keys across en and fa", () => {
    expect(keysForTg(fa)).toEqual(keysForTg(en));
  });

  it("defines all shared keys in en, fgl, and fa", () => {
    const enShared = sharedKeys(en);
    expect(sharedKeys(fgl)).toEqual(enShared);
    expect(sharedKeys(fa)).toEqual(enShared);
  });

  it("keeps placeholder names consistent across all locales", () => {
    for (const key of keysForCli(en)) {
      expect(extractPlaceholders(fgl[key as keyof typeof fgl]), `fgl mismatch on ${key}`).toEqual(
        extractPlaceholders(en[key as keyof typeof en]),
      );
    }

    for (const key of keysForTg(en)) {
      expect(extractPlaceholders(fa[key as keyof typeof fa]), `fa mismatch on ${key}`).toEqual(
        extractPlaceholders(en[key as keyof typeof en]),
      );
    }
  });

  it("uses only ASCII characters and no Persian script in fgl", () => {
    for (const [key, value] of Object.entries(fgl)) {
      expect(/^[\x20-\x7E]+$/.test(value), `non-ASCII in fgl.${key}: ${value}`).toBe(true);
    }
  });

  it("has non-empty flat string values in every locale", () => {
    for (const [locale, dict] of [
      ["en", en],
      ["fgl", fgl],
      ["fa", fa],
    ] as const) {
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value, `${locale}.${key} type`).toBe("string");
        expect(value.trim().length, `${locale}.${key} empty`).toBeGreaterThan(0);
      }
    }
  });
});

describe("i18n translator", () => {
  it("interpolates placeholders and falls back cleanly", () => {
    expect(t("en", "rem.deleted", { id: 3 })).toBe("Reminder #3 deleted.");
    expect(t("fgl", "rem.deleted", { id: 3 })).toBe("Yaadavar #3 hazf shod.");
    expect(t("fa", "rem.deleted", { id: 3 })).toBe("یادآور #3 حذف شد.");
  });

  it("creates a locale-bound translator", () => {
    const tr = createTranslator("fgl");
    expect(tr("cli.welcome")).toBe("Salam! Man Niloofar hastam.");
    expect(hasKey("fgl", "cli.welcome")).toBe(true);
    expect(hasKey("fgl", "tg.welcome")).toBe(false);
    expect(getMessages("en")["cli.welcome"]).toBe("Hello! I am Niloofar.");
  });

  it("keeps unknown placeholders and falls back to key name for missing keys", () => {
    expect(formatMessage("Hi {name}", {})).toBe("Hi {name}");
    expect(t("fgl", "nonexistent.key")).toBe("nonexistent.key");
  });
});
