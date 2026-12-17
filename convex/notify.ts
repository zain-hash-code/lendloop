import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { signHeaders } from "./signing";

const MAX_ATTEMPTS = 5;

/**
 * Sends a signed loan event to the n8n webhook. Runs from the scheduler, so the user's
 * mutation never waits on n8n. Retries with exponential backoff; every failure is
 * recorded on the loan so it is visible in the app, never silent.
 */
export const sendLoanEvent = internalAction({
  args: { loanId: v.id("loans"), eventId: v.string(), attempt: v.number() },
  handler: async (ctx, { loanId, eventId, attempt }) => {
    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_TO_N8N_SECRET;
    const record = (status: "sent" | "failed", detail?: string) =>
      ctx.runMutation(internal.automation.recordEvent, {
        loanId,
        kind: "request_notification",
        status,
        idempotencyKey: eventId,
        detail,
      });

    if (!url || !secret) {
      await record("failed", "n8n webhook not configured");
      return;
    }
    const context = await ctx.runQuery(internal.automation.loanEventContext, { loanId });
    if (!context) return;

    const body = JSON.stringify({ eventId, type: "loan.status_changed", ...context });
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": eventId, ...(await signHeaders(secret, body)) },
        body,
      });
      if (!res.ok) throw new Error(`n8n responded ${res.status}`);
      await record("sent");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await record("failed", `attempt ${attempt + 1}: ${message}`);
      if (attempt + 1 < MAX_ATTEMPTS) {
        const delayMs = 30_000 * 2 ** attempt; // 30s, 1m, 2m, 4m
        await ctx.scheduler.runAfter(delayMs, internal.notify.sendLoanEvent, { loanId, eventId, attempt: attempt + 1 });
      }
    }
  },
});
