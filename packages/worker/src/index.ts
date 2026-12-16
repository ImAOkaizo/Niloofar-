import { authorizeBearerRequest, constantTimeEqual, type AuthCheckResult } from "./auth.js";
import type {
  D1DatabaseLike,
  D1MetaLike,
  D1PreparedStatementLike,
  D1ResultLike,
  ExecutionContextLike,
  ScheduledEventLike,
  WorkerEnv,
} from "./d1Types.js";
import { handleWorkerRequest } from "./router.js";
import { D1Storage } from "./storage/d1.js";

/** Cloudflare Worker entrypoint exposing REST API (M5) and cron skeleton (M7). */
const worker = {
  fetch(request: Request, env: WorkerEnv, _ctx?: ExecutionContextLike): Promise<Response> {
    return handleWorkerRequest(request, env);
  },

  // Notification delivery via cron trigger is implemented in Milestone 7.
  scheduled(
    _event: ScheduledEventLike,
    _env: WorkerEnv,
    _ctx: ExecutionContextLike,
  ): Promise<void> {
    return Promise.resolve();
  },
};

export default worker;
export { authorizeBearerRequest, constantTimeEqual, D1Storage, handleWorkerRequest };
export type {
  AuthCheckResult,
  D1DatabaseLike,
  D1MetaLike,
  D1PreparedStatementLike,
  D1ResultLike,
  ExecutionContextLike,
  ScheduledEventLike,
  WorkerEnv,
};
