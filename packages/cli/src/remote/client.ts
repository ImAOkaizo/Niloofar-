import {
  err,
  ok,
  type CreateReminderInput,
  type CreateTodoListInput,
  type DeliveryAckItem,
  type DeliveryRecord,
  type DueNotification,
  type ErrorCode,
  type MessageParams,
  type NotificationChannel,
  type NotificationKind,
  type Reminder,
  type ReminderService,
  type Result,
  type SessionRecord,
  type SettingKey,
  type Storage,
  type TodoList,
  type TodoService,
  type UpdateReminderPatch,
  type UpdateTodoListPatch,
  type UpdateTodoListStoragePatch,
} from "@niloofar/core";

/** Minimal fetch function signature for HTTP client injection in tests. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Structured remote error thrown across the `Storage` boundary when HTTP/network fails. */
export class RemoteApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly params?: MessageParams,
  ) {
    super(code);
    this.name = "RemoteApiError";
  }
}

/** Options for constructing `RemoteApiClient`. */
export interface RemoteApiClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: FetchLike;
}

function isApiErrorPayload(
  raw: unknown,
): raw is { ok: false; code: ErrorCode; params?: MessageParams } {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return obj.ok === false && typeof obj.code === "string";
}

function isApiSuccessPayload(raw: unknown): raw is { ok: true; data: unknown } {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return obj.ok === true && Object.hasOwn(obj, "data");
}

/** HTTP client speaking the Niloofar Worker REST API with Bearer auth. */
export class RemoteApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: RemoteApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  /** Execute an authenticated JSON API request and return a core `Result`. */
  async request<T>(method: string, path: string, body?: unknown): Promise<Result<T>> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      accept: "application/json",
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    } catch {
      return err("err.network");
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      return response.status === 401 ? err("err.unauthorized") : err("err.unexpected");
    }

    if (isApiSuccessPayload(parsed)) {
      return ok(parsed.data as T);
    }
    if (isApiErrorPayload(parsed)) {
      return parsed.params !== undefined ? err(parsed.code, parsed.params) : err(parsed.code);
    }
    return response.status === 401 ? err("err.unauthorized") : err("err.unexpected");
  }

  /** Fetch undelivered due notifications for `channel` via `GET /api/due`. */
  fetchDue(channel: NotificationChannel = "windows"): Promise<Result<DueNotification[]>> {
    return this.request<DueNotification[]>(
      "GET",
      `/api/due?channel=${encodeURIComponent(channel)}`,
    );
  }

  /** Acknowledge delivered notifications via `POST /api/ack`. */
  ackDeliveries(items: readonly DeliveryAckItem[]): Promise<Result<{ acknowledged: number }>> {
    return this.request<{ acknowledged: number }>("POST", "/api/ack", { items });
  }
}

function isValidPositiveId(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1;
}

/** `ReminderService` implementation backed by the remote Worker REST API. */
export class RemoteReminderService implements ReminderService {
  constructor(private readonly client: RemoteApiClient) {}

  /** Create a new reminder via `POST /api/reminders`. */
  create(input: CreateReminderInput): Promise<Result<Reminder>> {
    return this.client.request<Reminder>("POST", "/api/reminders", input);
  }

  /** List pending reminders sorted by due time via `GET /api/reminders`. */
  list(): Promise<Result<Reminder[]>> {
    return this.client.request<Reminder[]>("GET", "/api/reminders");
  }

  /** Fetch one reminder by ID via `GET /api/reminders/:id`. */
  get(id: number): Promise<Result<Reminder>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<Reminder>("GET", `/api/reminders/${String(id)}`);
  }

  /** Update only fields present in `patch` via `PATCH /api/reminders/:id`. */
  update(id: number, patch: UpdateReminderPatch): Promise<Result<Reminder>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<Reminder>("PATCH", `/api/reminders/${String(id)}`, patch);
  }

  /** Delete one reminder via `DELETE /api/reminders/:id`. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const res = await this.client.request<null>("DELETE", `/api/reminders/${String(id)}`);
    if (!res.ok) {
      return res;
    }
    return ok(undefined);
  }

  /** Delete all reminders via `DELETE /api/reminders`. */
  deleteAll(): Promise<Result<number>> {
    return this.client.request<number>("DELETE", "/api/reminders");
  }
}

/** `TodoService` implementation backed by the remote Worker REST API. */
export class RemoteTodoService implements TodoService {
  constructor(private readonly client: RemoteApiClient) {}

  /** Create a new todo list via `POST /api/todos`. */
  create(input: CreateTodoListInput): Promise<Result<TodoList>> {
    return this.client.request<TodoList>("POST", "/api/todos", input);
  }

  /** List all todo lists via `GET /api/todos`. */
  list(): Promise<Result<TodoList[]>> {
    return this.client.request<TodoList[]>("GET", "/api/todos");
  }

  /** Fetch one todo list by ID via `GET /api/todos/:id`. */
  get(id: number): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<TodoList>("GET", `/api/todos/${String(id)}`);
  }

  /** Update selected fields of a todo list via `PATCH /api/todos/:id`. */
  update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<TodoList>("PATCH", `/api/todos/${String(id)}`, patch);
  }

  /** Toggle a task's done flag via `PATCH /api/todos/:id/items/:itemId`. */
  setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>> {
    if (!isValidPositiveId(listId)) {
      return Promise.resolve(err("err.invalid_id", { id: String(listId) }));
    }
    if (!isValidPositiveId(itemId)) {
      return Promise.resolve(err("err.invalid_id", { id: String(itemId) }));
    }
    return this.client.request<TodoList>(
      "PATCH",
      `/api/todos/${String(listId)}/items/${String(itemId)}`,
      { done },
    );
  }

  /** Delete one todo list via `DELETE /api/todos/:id`. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const res = await this.client.request<null>("DELETE", `/api/todos/${String(id)}`);
    if (!res.ok) {
      return res;
    }
    return ok(undefined);
  }

  /** Delete all todo lists via `DELETE /api/todos`. */
  deleteAll(): Promise<Result<number>> {
    return this.client.request<number>("DELETE", "/api/todos");
  }
}

function unwrapOrThrow<T>(res: Result<T>): T {
  if (!res.ok) {
    throw new RemoteApiError(res.code, res.params);
  }
  return res.data;
}

/** Remote `Storage` adapter delegating settings and reminder queries to `RemoteApiClient`. */
export class RemoteStorage implements Storage {
  constructor(private readonly client: RemoteApiClient) {}

  /** Create a reminder through the remote API. */
  async createReminder(input: CreateReminderInput, _nowIso: string): Promise<Reminder> {
    return unwrapOrThrow(await this.client.request<Reminder>("POST", "/api/reminders", input));
  }

  /** List reminders through the remote API. */
  async listReminders(): Promise<Reminder[]> {
    return unwrapOrThrow(await this.client.request<Reminder[]>("GET", "/api/reminders"));
  }

  /** Get one reminder through the remote API, returning null on `err.not_found`. */
  async getReminder(id: number): Promise<Reminder | null> {
    const res = await this.client.request<Reminder>("GET", `/api/reminders/${String(id)}`);
    if (!res.ok) {
      if (res.code === "err.not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Update a reminder through the remote API, returning null on `err.not_found`. */
  async updateReminder(
    id: number,
    patch: UpdateReminderPatch,
    _nowIso: string,
  ): Promise<Reminder | null> {
    const res = await this.client.request<Reminder>("PATCH", `/api/reminders/${String(id)}`, patch);
    if (!res.ok) {
      if (res.code === "err.not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Delete one reminder through the remote API. */
  async deleteReminder(id: number): Promise<boolean> {
    const res = await this.client.request<null>("DELETE", `/api/reminders/${String(id)}`);
    if (!res.ok) {
      if (res.code === "err.not_found") {
        return false;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return true;
  }

  /** Delete all reminders through the remote API. */
  async deleteAllReminders(): Promise<number> {
    return unwrapOrThrow(await this.client.request<number>("DELETE", "/api/reminders"));
  }

  /** Cleanup runs on the Worker's daily cron, never from the CLI. */
  deleteRemindersDueBefore(_cutoffIso: string): Promise<number> {
    return Promise.reject(
      new Error("deleteRemindersDueBefore is not supported by the remote CLI client."),
    );
  }

  /** Create a todo list through the remote API. */
  async createTodoList(input: CreateTodoListInput, _nowIso: string): Promise<TodoList> {
    return unwrapOrThrow(await this.client.request<TodoList>("POST", "/api/todos", input));
  }

  /** List all todo lists through the remote API. */
  async listTodoLists(): Promise<TodoList[]> {
    return unwrapOrThrow(await this.client.request<TodoList[]>("GET", "/api/todos"));
  }

  /** Get one todo list through the remote API, returning null on `err.todo_not_found`. */
  async getTodoList(id: number): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>("GET", `/api/todos/${String(id)}`);
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Update a todo list through the remote API, returning null on `err.todo_not_found`. */
  async updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    _nowIso: string,
  ): Promise<TodoList | null> {
    const payload: UpdateTodoListPatch = {};
    if (patch.name !== undefined) {
      payload.name = patch.name;
    }
    if (patch.dueDate !== undefined) {
      payload.dueDate = patch.dueDate;
    }
    if (patch.addTasks !== undefined) {
      payload.addTasks = patch.addTasks;
    }
    if (patch.removeItemIds !== undefined) {
      payload.removeItemIds = patch.removeItemIds;
    }
    const res = await this.client.request<TodoList>("PATCH", `/api/todos/${String(id)}`, payload);
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Toggle a task's done flag through the remote API, returning null on `err.todo_not_found`. */
  async setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    _completedAt: string | null,
    _nowIso: string,
  ): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>(
      "PATCH",
      `/api/todos/${String(listId)}/items/${String(itemId)}`,
      { done },
    );
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Delete one todo list through the remote API. */
  async deleteTodoList(id: number): Promise<boolean> {
    const res = await this.client.request<null>("DELETE", `/api/todos/${String(id)}`);
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return false;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return true;
  }

  /** Delete all todo lists through the remote API. */
  async deleteAllTodoLists(): Promise<number> {
    return unwrapOrThrow(await this.client.request<number>("DELETE", "/api/todos"));
  }

  /** Todo cleanup runs on the Worker's daily cron, never from the CLI. */
  deleteCompletedTodoListsBefore(_cutoffIso: string): Promise<number> {
    return Promise.reject(
      new Error("deleteCompletedTodoListsBefore is not supported by the remote CLI client."),
    );
  }

  /** Fetch one shared setting from `/api/settings/:key`. */
  async getSetting(key: SettingKey): Promise<string | null> {
    return unwrapOrThrow(
      await this.client.request<string | null>("GET", `/api/settings/${encodeURIComponent(key)}`),
    );
  }

  /** Persist one shared setting via `/api/settings/:key`. */
  async setSetting(key: SettingKey, value: string): Promise<void> {
    unwrapOrThrow(
      await this.client.request<{ key: SettingKey; value: string }>(
        "PUT",
        `/api/settings/${encodeURIComponent(key)}`,
        { value },
      ),
    );
  }

  /** Fetch all shared settings from `/api/settings`. */
  async getAllSettings(): Promise<Partial<Record<SettingKey, string>>> {
    return unwrapOrThrow(
      await this.client.request<Partial<Record<SettingKey, string>>>("GET", "/api/settings"),
    );
  }

  /** Deliveries are managed server-side on D1 (used starting Milestone 7). */
  recordDelivery(_record: DeliveryRecord): Promise<void> {
    return Promise.reject(new Error("recordDelivery is not supported by the remote CLI client."));
  }

  /** Deliveries are queried server-side via `/api/due` (Milestone 7). */
  listDeliveries(_channel?: NotificationChannel): Promise<DeliveryRecord[]> {
    return Promise.reject(new Error("listDeliveries is not supported by the remote CLI client."));
  }

  /** Deliveries are managed server-side on D1 (used starting Milestone 7). */
  hasDelivery(
    _reminderId: number,
    _kind: NotificationKind,
    _channel: NotificationChannel,
  ): Promise<boolean> {
    return Promise.reject(new Error("hasDelivery is not supported by the remote CLI client."));
  }

  /** Delivery clearing on schedule edits is handled server-side. */
  clearDeliveriesForReminder(_reminderId: number): Promise<void> {
    return Promise.resolve();
  }

  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  getSession(_chatId: string): Promise<SessionRecord | null> {
    return Promise.reject(new Error("getSession is not supported by the remote CLI client."));
  }

  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  setSession(_session: SessionRecord): Promise<void> {
    return Promise.reject(new Error("setSession is not supported by the remote CLI client."));
  }

  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  deleteSession(_chatId: string): Promise<void> {
    return Promise.reject(new Error("deleteSession is not supported by the remote CLI client."));
  }
}
