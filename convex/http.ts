import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { verify } from "./signing";

const http = httpRouter();
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

/** n8n daily job: fetch overdue loans. Signed over "GET /n8n/overdue-loans". */
http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    if (!(await verify(req, process.env.N8N_TO_LENDLOOP_SECRET, "GET /n8n/overdue-loans"))) {
      return json({ error: "invalid signature" }, 401);
    }
    return json(await ctx.runQuery(internal.automation.overdueLoans, {}));
  }),
});

/** n8n writes back each reminder's outcome. Idempotent per loan per day. */
http.route({
  path: "/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const raw = await req.text();
    if (!(await verify(req, process.env.N8N_TO_LENDLOOP_SECRET, raw))) {
      return json({ error: "invalid signature" }, 401);
    }
    let body: { loanId?: unknown; reminderDate?: unknown; status?: unknown; detail?: unknown };
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    const { loanId, reminderDate, status, detail } = body;
    if (typeof loanId !== "string" || typeof reminderDate !== "string" || (status !== "sent" && status !== "failed")) {
      return json({ error: "loanId, reminderDate and status (sent|failed) are required" }, 400);
    }
    const result = await ctx.runMutation(internal.automation.recordEvent, {
      loanId,
      kind: "overdue_reminder",
      status,
      idempotencyKey: `reminder:${loanId}:${reminderDate}`,
      detail: typeof detail === "string" ? detail : undefined,
    });
    return json(result, result.ok ? 200 : 404);
  }),
});

export default http;
