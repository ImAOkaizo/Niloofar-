import {
  formatDisplayTime,
  formatDueNotificationText,
  formatMissedGroupText,
  t,
  utcIsoToLocalDateTime,
  type CliLocale,
  type Clock,
  type DeliveryAckItem,
  type DueNotification,
  type Result,
  type Storage,
} from "@niloofar/core";
import type { ConfigStore } from "../config.js";
import { loadCliSettings, type ResolvedCliSettings } from "../settings.js";
import type { ToastNotifier } from "./notifier.js";

/** Default daemon polling interval in milliseconds (30 seconds per PLAN.md §7). */
export const DEFAULT_DAEMON_POLL_INTERVAL_MS = 30_000;

const STARTUP_MISSED_GRACE_MS = 60_000;
const MAX_GROUPED_LINES = 4;

/** Remote API surface consumed by `NotificationDaemon`. */
export interface DaemonApiClient {
  fetchDue(channel: "windows"): Promise<Result<DueNotification[]>>;
  ackDeliveries(items: readonly DeliveryAckItem[]): Promise<Result<{ acknowledged: number }>>;
}

/** Summary of a single daemon poll tick. */
export interface DaemonPollResult {
  fetched: number;
  toasted: number;
  acked: number;
}

/** Construction options for `NotificationDaemon`. */
export interface NotificationDaemonOptions {
  apiClient: DaemonApiClient;
  storage: Storage;
  configStore: ConfigStore;
  notifier: ToastNotifier;
  clock: Clock;
  pollIntervalMs?: number;
  onInfo?: (message: string) => void;
  onError?: (message: string) => void;
}

function toAckItems(items: readonly DueNotification[]): DeliveryAckItem[] {
  return items.map((item) => ({
    reminderId: item.reminderId,
    kind: item.kind,
    channel: item.channel,
  }));
}

function buildGroupedStartupMessage(
  items: readonly DueNotification[],
  locale: CliLocale,
  settings: ResolvedCliSettings,
): string {
  const byReminder = new Map<number, DueNotification>();
  for (const item of items) {
    const existing = byReminder.get(item.reminderId);
    if (existing === undefined || item.kind === "due") {
      byReminder.set(item.reminderId, item);
    }
  }

  const header = formatMissedGroupText(byReminder.size, locale);
  const summaries = [...byReminder.values()].slice(0, MAX_GROUPED_LINES).map((item) => {
    const local = utcIsoToLocalDateTime(item.dueAt, settings.calendar, settings.tz);
    const timeStr = formatDisplayTime({ hour: local.hour, minute: local.minute }, locale);
    return `- ${item.name} (${timeStr})`;
  });

  return [header, ...summaries].join("\n");
}

function pickRepresentativeNotification(
  items: readonly DueNotification[],
): DueNotification | undefined {
  return items.find((item) => item.kind === "due") ?? items[0];
}

/** Background Windows toast notification poller backed by `/api/due` and `/api/ack`. */
export class NotificationDaemon {
  private readonly apiClient: DaemonApiClient;
  private readonly storage: Storage;
  private readonly configStore: ConfigStore;
  private readonly notifier: ToastNotifier;
  private readonly clock: Clock;
  readonly pollIntervalMs: number;
  private readonly onInfo: (message: string) => void;
  private readonly onError: (message: string) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(options: NotificationDaemonOptions) {
    this.apiClient = options.apiClient;
    this.storage = options.storage;
    this.configStore = options.configStore;
    this.notifier = options.notifier;
    this.clock = options.clock;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_DAEMON_POLL_INTERVAL_MS;
    this.onInfo = options.onInfo ?? (() => undefined);
    this.onError = options.onError ?? (() => undefined);
  }

  /** Run a single poll cycle; startup ticks group multiple missed reminders into one toast. */
  async pollOnce(isStartup = false): Promise<DaemonPollResult> {
    const config = await this.configStore.load();
    let settings: ResolvedCliSettings;
    try {
      settings = await loadCliSettings(this.storage, config.langCli);
    } catch {
      const locale: CliLocale = config.langCli ?? "en";
      this.onError(t(locale, "cli.daemon_poll_error", { code: "err.network" }));
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const locale: CliLocale = settings.langCli ?? config.langCli ?? "en";
    if (!settings.channels.includes("windows")) {
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const dueRes = await this.apiClient.fetchDue("windows");
    if (!dueRes.ok) {
      this.onError(t(locale, "cli.daemon_poll_error", { code: dueRes.code }));
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const items = dueRes.data;
    if (items.length === 0) {
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const title = t(locale, "cli.daemon_toast_title");

    if (isStartup) {
      const uniqueIds = new Set(items.map((item) => item.reminderId));
      let message: string | null = null;
      if (uniqueIds.size > 1) {
        message = buildGroupedStartupMessage(items, locale, settings);
      } else {
        const rep = pickRepresentativeNotification(items);
        if (rep !== undefined) {
          const isOverdueOnStart =
            this.clock.now().getTime() - Date.parse(rep.scheduledAt) > STARTUP_MISSED_GRACE_MS;
          message = formatDueNotificationText(rep, {
            locale,
            calendar: settings.calendar,
            tz: settings.tz,
            forceMissed: isOverdueOnStart,
          });
        }
      }

      if (message === null) {
        return { fetched: items.length, toasted: 0, acked: 0 };
      }

      try {
        await this.notifier.notify(title, message);
      } catch {
        this.onError(t(locale, "cli.daemon_poll_error", { code: "err.unexpected" }));
        return { fetched: items.length, toasted: 0, acked: 0 };
      }

      const ackRes = await this.apiClient.ackDeliveries(toAckItems(items));
      if (!ackRes.ok) {
        this.onError(t(locale, "cli.daemon_poll_error", { code: ackRes.code }));
        return { fetched: items.length, toasted: 1, acked: 0 };
      }
      this.onInfo(
        `Startup poll delivered 1 toast (${String(items.length)} item(s), ${String(ackRes.data.acknowledged)} acked).`,
      );
      return { fetched: items.length, toasted: 1, acked: ackRes.data.acknowledged };
    }

    const delivered: DeliveryAckItem[] = [];
    let toasted = 0;

    for (const item of items) {
      const text = formatDueNotificationText(item, {
        locale,
        calendar: settings.calendar,
        tz: settings.tz,
      });
      try {
        await this.notifier.notify(title, text);
        toasted += 1;
        delivered.push({
          reminderId: item.reminderId,
          kind: item.kind,
          channel: item.channel,
        });
      } catch {
        this.onError(t(locale, "cli.daemon_poll_error", { code: "err.unexpected" }));
      }
    }

    if (delivered.length === 0) {
      return { fetched: items.length, toasted: 0, acked: 0 };
    }

    const ackRes = await this.apiClient.ackDeliveries(delivered);
    if (!ackRes.ok) {
      this.onError(t(locale, "cli.daemon_poll_error", { code: ackRes.code }));
      return { fetched: items.length, toasted, acked: 0 };
    }

    this.onInfo(
      `Delivered ${String(toasted)} toast(s), acknowledged ${String(ackRes.data.acknowledged)} item(s).`,
    );
    return {
      fetched: items.length,
      toasted,
      acked: ackRes.data.acknowledged,
    };
  }

  /** Run the startup poll immediately and start periodic 30s polling until `stop()` is called. */
  async start(): Promise<void> {
    if (this.timer !== null) {
      return;
    }

    await this.pollOnce(true);

    this.timer = setInterval(() => {
      if (this.polling) {
        return;
      }
      this.polling = true;
      void this.pollOnce(false).finally(() => {
        this.polling = false;
      });
    }, this.pollIntervalMs);
  }

  /** Stop the background polling timer. */
  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
