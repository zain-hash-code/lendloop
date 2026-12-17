import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { firstName, today } from "./model";

/** Minimal context for a loan notification: only what the message needs. */
export const loanEventContext = internalQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const tool = await ctx.db.get(loan.toolId);
    // Pending/cancelled requests go to the lender; decisions and returns go to the borrower.
    const recipientId = loan.status === "pending" || loan.status === "cancelled" ? loan.lenderId : loan.borrowerId;
    const recipient = await ctx.db.get(recipientId);
    if (!recipient) return null;
    return {
      status: loan.status,
      toolName: tool?.name ?? "a tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { name: firstName(recipient.name), email: recipient.email ?? null },
    };
  },
});

/** Approved loans whose end date has passed. Fields limited to what a reminder needs. */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const d = today();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", d))
      .collect();
    const out = [];
    for (const l of loans) {
      const borrower = await ctx.db.get(l.borrowerId);
      const tool = await ctx.db.get(l.toolId);
      if (!borrower?.email) continue;
      out.push({
        loanId: l._id,
        toolName: tool?.name ?? "a tool",
        endDate: l.endDate,
        borrower: { name: firstName(borrower.name), email: borrower.email },
      });
    }
    return { date: d, loans: out };
  },
});

/**
 * Idempotent write of an automation outcome. A key that already succeeded is never
 * written twice; a failed attempt is upgraded in place when a retry succeeds.
 */
export const recordEvent = internalMutation({
  args: {
    loanId: v.string(),
    kind: v.union(v.literal("request_notification"), v.literal("overdue_reminder")),
    status: v.union(v.literal("sent"), v.literal("failed")),
    idempotencyKey: v.string(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (!loanId) return { ok: false as const, reason: "unknown loan" };
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing?.status === "sent") return { ok: true as const, duplicate: true };
    const detail = args.detail?.slice(0, 300);
    if (existing) {
      await ctx.db.patch(existing._id, { status: args.status, detail, attempts: existing.attempts + 1, at: Date.now() });
    } else {
      await ctx.db.insert("automationEvents", {
        loanId,
        kind: args.kind,
        status: args.status,
        idempotencyKey: args.idempotencyKey,
        attempts: 1,
        detail,
        at: Date.now(),
      });
    }
    return { ok: true as const, duplicate: false };
  },
});
