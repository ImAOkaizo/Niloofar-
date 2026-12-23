/** Supported terminal UI languages. */
export type CliLocale = "en" | "fgl";

/** Supported Telegram UI languages. */
export type TgLocale = "fa" | "en";

/** All supported UI locales across front-ends. */
export type Locale = CliLocale | TgLocale;

/** Registered item types in Niloofar (extensible in future milestones). */
export type ItemType = "rem" | "todo";

/** Supported calendar systems for date input and display. */
export type CalendarType = "jalali" | "gregorian";

/** Supported notification delivery channels. */
export type NotificationChannel = "telegram" | "windows";

/** Notification timing kinds for a reminder. */
export type NotificationKind = "pre" | "due";

/** Persisted reminder entity (dueAt is stored as UTC ISO-8601). */
export interface Reminder {
  id: number;
  name: string;
  dueAt: string;
  leadMin: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Input required to create a new reminder. */
export interface CreateReminderInput {
  name: string;
  dueAt: string;
  leadMin?: number | null;
}

/** Partial patch for editing only selected reminder fields. */
export interface UpdateReminderPatch {
  name?: string;
  dueAt?: string;
  leadMin?: number | null;
}

/** Task item in a todo list; id is 1..n per list (never reused; D1 PK is (list_id, id)). */
export interface TodoItem {
  id: number;
  listId: number;
  text: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Persisted todo list entity (dueDate is date-only Gregorian YYYY-MM-DD or null). */
export interface TodoList {
  id: number;
  name: string;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: TodoItem[];
}

/** Input required to create a new todo list. */
export interface CreateTodoListInput {
  name: string;
  dueDate?: string | null;
  tasks?: string[];
}

/** Partial patch for editing a todo list (name, date, add/remove tasks). */
export interface UpdateTodoListPatch {
  name?: string;
  dueDate?: string | null;
  addTasks?: string[];
  removeItemIds?: number[];
}

/** Storage-level patch including the computed completedAt state. */
export interface UpdateTodoListStoragePatch extends UpdateTodoListPatch {
  completedAt?: string | null;
}

/** Delivery log entry preventing duplicate notifications per channel/kind. */
export interface DeliveryRecord {
  reminderId: number;
  kind: NotificationKind;
  channel: NotificationChannel;
  deliveredAt: string;
}

/** Single notification due for delivery on a specific channel. */
export interface DueNotification {
  reminderId: number;
  name: string;
  dueAt: string;
  scheduledAt: string;
  kind: NotificationKind;
  channel: NotificationChannel;
  leadMin: number;
  missed24h: boolean;
}

/** Payload item used to acknowledge a delivered notification. */
export interface DeliveryAckItem {
  reminderId: number;
  kind: NotificationKind;
  channel: NotificationChannel;
}

/** Stateless bot conversation session stored with an expiration timestamp. */
export interface SessionRecord {
  chatId: string;
  state: string;
  expiresAt: string;
}

/** Supported persistent settings keys. */
export type SettingKey = "lang.cli" | "lang.tg" | "pre" | "calendar" | "tz" | "channels";

/** Resolved application settings map. */
export interface SettingsData {
  "lang.cli"?: CliLocale;
  "lang.tg": TgLocale;
  pre: number;
  calendar: CalendarType;
  tz: string;
  channels: NotificationChannel[];
}

/** Localized error codes returned by core boundaries. */
export type ErrorCode =
  | "err.unknown_command"
  | "err.unknown_type"
  | "err.unknown_flag"
  | "err.missing_flag_value"
  | "err.unclosed_quote"
  | "err.unexpected_arg"
  | "err.missing_type"
  | "err.missing_id"
  | "err.missing_task_id"
  | "err.invalid_name"
  | "err.invalid_date"
  | "err.invalid_time"
  | "err.invalid_pre"
  | "err.invalid_id"
  | "err.invalid_task"
  | "err.too_many_tasks"
  | "err.todo_not_found"
  | "err.task_not_found"
  | "err.past"
  | "err.not_found"
  | "err.invalid_setting_key"
  | "err.invalid_setting_value"
  | "err.unauthorized"
  | "err.network"
  | "err.unexpected";

/** Interpolation parameters for localized messages and errors. */
export type MessageParams = Record<string, string | number>;

/** Discriminated result value returned across core boundaries instead of throwing. */
export type Result<T, E extends string = ErrorCode> =
  { ok: true; data: T } | { ok: false; code: E; params?: MessageParams };

/** Construct a successful Result value. */
export function ok<T>(data: T): Result<T, never> {
  return { ok: true, data };
}

/** Construct a failed Result value with a localized error code. */
export function err<E extends string = ErrorCode>(
  code: E,
  params?: MessageParams,
): Result<never, E> {
  if (params === undefined) {
    return { ok: false, code };
  }
  return { ok: false, code, params };
}
