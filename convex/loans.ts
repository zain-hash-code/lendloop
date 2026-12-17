import { v, ConvexError } from "convex/values";
import { mutation, query, type QueryCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { firstName, overlappingApproved, requireAdmin, requireUser, validateRange, currentUser } from "./model";

async function notify(ctx: MutationCtx, loanId: Id<"loans">, status: Doc<"loans">["status"]) {
  // Event id is unique per loan state, so n8n and our write-backs can dedupe retries.
  await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, {
    loanId,
    eventId: `loan:${loanId}:${status}`,
    attempt: 0,
  });
}

async function view(ctx: QueryCtx, loan: Doc<"loans">) {
  const tool = await ctx.db.get(loan.toolId);
  const borrower = await ctx.db.get(loan.borrowerId);
  const lender = await ctx.db.get(loan.lenderId);
  const events = await ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", loan._id)).collect();
  const latest = events.sort((a, b) => b.at - a.at)[0];
  return {
    _id: loan._id,
    toolName: tool?.name ?? "(deleted tool)",
    borrowerName: borrower ? firstName(borrower.name) : "?",
    lenderName: lender ? firstName(lender.name) : "?",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    lastAutomation: latest ? { kind: latest.kind, status: latest.status, at: latest.at } : null,
  };
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");
    validateRange(startDate, endDate);
    if ((await overlappingApproved(ctx, toolId, startDate, endDate)).length > 0) {
      throw new ConvexError("The tool is already lent out for part of those dates.");
    }
    const mine = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).collect();
    if (mine.some((l) => l.toolId === toolId && l.status === "pending")) {
      throw new ConvexError("You already have a pending request for this tool.");
    }
    const loanId = await ctx.db.insert("loans", {
      toolId,
      lenderId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
    });
    await notify(ctx, loanId, "pending");
    return loanId;
  },
});

/** Only the lender of a pending request can approve or decline it. */
export const decide = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approved"), v.literal("declined")) },
  handler: async (ctx, { loanId, decision }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.lenderId !== me._id) throw new ConvexError("Request not found.");
    if (loan.status !== "pending") throw new ConvexError(`This request is already ${loan.status}.`);
    if (decision === "approved") {
      const clash = await overlappingApproved(ctx, loan.toolId, loan.startDate, loan.endDate);
      if (clash.length > 0) throw new ConvexError("Those dates now clash with another approved loan.");
    }
    await ctx.db.patch(loanId, { status: decision });
    await notify(ctx, loanId, decision);
  },
});

/** The lender marks the tool as back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.lenderId !== me._id) throw new ConvexError("Loan not found.");
    if (loan.status !== "approved") throw new ConvexError("Only approved loans can be marked returned.");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await notify(ctx, loanId, "returned");
  },
});

/** The borrower withdraws a request that hasn't been decided. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.borrowerId !== me._id) throw new ConvexError("Request not found.");
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be cancelled.");
    await ctx.db.patch(loanId, { status: "cancelled" });
    await notify(ctx, loanId, "cancelled");
  },
});

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => view(ctx, l)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db.query("loans").withIndex("by_lender", (q) => q.eq("lenderId", me._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => view(ctx, l)));
  },
});

export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return await Promise.all(loans.map((l) => view(ctx, l)));
  },
});
