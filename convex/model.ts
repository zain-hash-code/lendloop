import { ConvexError } from "convex/values";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

export const CATEGORIES = ["power tools", "hand tools", "garden", "kitchen", "camping", "cleaning", "other"];
export const CONDITIONS = ["new", "good", "fair", "worn"];
export const MAX_LOAN_DAYS = 30;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

type Ctx = QueryCtx | MutationCtx;

export async function currentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const user = await currentUser(ctx);
  if (!user) throw new ConvexError("Please sign in.");
  return user;
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") throw new ConvexError("Admins only.");
  return user;
}

export function cleanText(value: string, field: string, max: number): string {
  const text = value.trim();
  if (text.length === 0 || text.length > max) throw new ConvexError(`${field} must be 1–${max} characters.`);
  return text;
}

export function oneOf(value: string, allowed: string[], field: string): string {
  if (!allowed.includes(value)) throw new ConvexError(`Unknown ${field}.`);
  return value;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function validateRange(start: string, end: string): void {
  if (!ISO_DAY.test(start) || !ISO_DAY.test(end)) throw new ConvexError("Dates must be YYYY-MM-DD.");
  if (start < today()) throw new ConvexError("Start date is in the past.");
  if (end < start) throw new ConvexError("End date is before start date.");
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (days > MAX_LOAN_DAYS) throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
}

/** Approved, not-yet-returned loans of a tool that overlap [start, end]. */
export async function overlappingApproved(
  ctx: Ctx,
  toolId: Id<"tools">,
  start: string,
  end: string,
): Promise<Doc<"loans">[]> {
  const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
  return loans.filter((l) => l.status === "approved" && l.startDate <= end && start <= l.endDate);
}

/** The approved loan covering today, if the tool is out. */
export async function activeLoan(ctx: Ctx, toolId: Id<"tools">): Promise<Doc<"loans"> | null> {
  const d = today();
  const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
  return loans.find((l) => l.status === "approved" && l.startDate <= d) ?? null;
}

export function firstName(name: string): string {
  return name.split(" ")[0] ?? name;
}
