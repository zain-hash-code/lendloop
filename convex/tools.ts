import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import { CATEGORIES, CONDITIONS, activeLoan, cleanText, oneOf, requireUser, currentUser } from "./model";

/** Public page: available tools, name and category only. No owner details, no auth needed. */
export const publicAvailable = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").collect();
    const out = [];
    for (const t of tools) {
      if (!(await activeLoan(ctx, t._id))) out.push({ _id: t._id, name: t.name, category: t.category });
    }
    return out;
  },
});

/** Signed-in browse view with availability, optionally filtered by category. */
export const list = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).collect()
      : await ctx.db.query("tools").collect();
    const rows = [];
    for (const t of tools) {
      const owner = await ctx.db.get(t.ownerId);
      const loan = await activeLoan(ctx, t._id);
      rows.push({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        isMine: t.ownerId === me._id,
        trustedLender: owner?.trustedLender ?? false,
        availability: loan ? `On loan until ${loan.endDate}` : "Available",
      });
    }
    return rows;
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    return await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();
  },
});

const toolFields = { name: v.string(), category: v.string(), condition: v.string(), description: v.string() };

function validated(a: { name: string; category: string; condition: string; description: string }) {
  return {
    name: cleanText(a.name, "Name", 80),
    category: oneOf(a.category, CATEGORIES, "category"),
    condition: oneOf(a.condition, CONDITIONS, "condition"),
    description: cleanText(a.description, "Description", 500),
  };
}

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", { ownerId: me._id, ...validated(args) });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...fields }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (tool.ownerId !== me._id) throw new ConvexError("You can only edit your own listings.");
    await ctx.db.patch(toolId, validated(fields));
  },
});

/** Owners delete their own listings; admins can remove any. Open requests are cancelled. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    const isAdmin = me.role === "admin";
    if (tool.ownerId !== me._id && !isAdmin) throw new ConvexError("You can only delete your own listings.");
    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
    if (!isAdmin && loans.some((l) => l.status === "approved")) {
      throw new ConvexError("This tool is on an approved loan. Mark it returned first.");
    }
    for (const l of loans) {
      if (l.status === "pending" || l.status === "approved") await ctx.db.patch(l._id, { status: "cancelled" });
    }
    await ctx.db.delete(toolId);
  },
});

export const options = query({
  args: {},
  handler: async () => ({ categories: CATEGORIES, conditions: CONDITIONS }),
});
