import type {
  CreateReminderInput,
  CreateTodoListInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  Result,
  SessionRecord,
  SettingKey,
  TodoList,
  UpdateReminderPatch,
  UpdateTodoListPatch,
  UpdateTodoListStoragePatch,
} from "./types.js";

/** Time source injected into core services for deterministic testing. */
export interface Clock {
  now(): Date;
}

/** Persistence abstraction implemented by InMemoryStorage, D1Storage, etc. */
export interface Storage {
  createReminder(input: CreateReminderInput, nowIso: string): Promise<Reminder>;
  listReminders(): Promise<Reminder[]>;
  getReminder(id: number): Promise<Reminder | null>;
  updateReminder(id: number, patch: UpdateReminderPatch, nowIso: string): Promise<Reminder | null>;
  deleteReminder(id: number): Promise<boolean>;
  deleteAllReminders(): Promise<number>;
  /** Delete reminders due before `cutoffIso` (ISO-8601 UTC) together with their deliveries; returns how many were removed. */
  deleteRemindersDueBefore(cutoffIso: string): Promise<number>;

  getSetting(key: SettingKey): Promise<string | null>;
  setSetting(key: SettingKey, value: string): Promise<void>;
  getAllSettings(): Promise<Partial<Record<SettingKey, string>>>;

  recordDelivery(record: DeliveryRecord): Promise<void>;
  listDeliveries(channel?: NotificationChannel): Promise<DeliveryRecord[]>;
  hasDelivery(
    reminderId: number,
    kind: NotificationKind,
    channel: NotificationChannel,
  ): Promise<boolean>;
  clearDeliveriesForReminder(reminderId: number): Promise<void>;

  createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList>;
  listTodoLists(): Promise<TodoList[]>;
  getTodoList(id: number): Promise<TodoList | null>;
  updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null>;
  setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    completedAt: string | null,
    nowIso: string,
  ): Promise<TodoList | null>;
  deleteTodoList(id: number): Promise<boolean>;
  deleteAllTodoLists(): Promise<number>;
  /** Delete completed lists with completedAt < cutoffIso and their items; return removed count. */
  deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number>;

  getSession(chatId: string): Promise<SessionRecord | null>;
  setSession(session: SessionRecord): Promise<void>;
  deleteSession(chatId: string): Promise<void>;
}

/** Core reminder service contract shared between CLI and Worker front-ends. */
export interface ReminderService {
  create(input: CreateReminderInput): Promise<Result<Reminder>>;
  list(): Promise<Result<Reminder[]>>;
  get(id: number): Promise<Result<Reminder>>;
  update(id: number, patch: UpdateReminderPatch): Promise<Result<Reminder>>;
  delete(id: number): Promise<Result<void>>;
  deleteAll(): Promise<Result<number>>;
}

/** Core todo-list service contract shared between CLI and Worker front-ends. */
export interface TodoService {
  create(input: CreateTodoListInput): Promise<Result<TodoList>>;
  list(): Promise<Result<TodoList[]>>;
  get(id: number): Promise<Result<TodoList>>;
  update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>>;
  setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>>;
  delete(id: number): Promise<Result<void>>;
  deleteAll(): Promise<Result<number>>;
}
