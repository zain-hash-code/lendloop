"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Tab = "browse" | "listings" | "requests" | "incoming" | "admin";

function errorText(e: unknown) {
  return e instanceof ConvexError ? String(e.data) : "Something went wrong. Please try again.";
}

function ago(ms: number) {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) return "today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

type LoanRow = {
  _id: Id<"loans">;
  toolName: string;
  borrowerName: string;
  lenderName: string;
  startDate: string;
  endDate: string;
  status: string;
  lastAutomation: { kind: string; status: string; at: number } | null;
};

function Activity({ loan }: { loan: LoanRow }) {
  const a = loan.lastAutomation;
  if (!a) return <span className="muted">—</span>;
  const what = a.kind === "overdue_reminder" ? "Reminder" : "Notification";
  return (
    <span className={a.status === "failed" ? "error" : "muted"}>
      {what} {a.status === "sent" ? "sent" : "failed"} {ago(a.at)}
    </span>
  );
}

export default function Dashboard() {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("browse");

  useEffect(() => {
    if (isAuthenticated) store().then(() => setReady(true));
  }, [isAuthenticated, store]);

  const me = useQuery(api.users.me, ready ? {} : "skip");

  return (
    <main className="wrap">
      <header className="top">
        <Link href="/" className="brand">LendLoop</Link>
        <div className="row">
          {me?.trustedLender && <span className="badge">★ Trusted Lender</span>}
          <UserButton />
        </div>
      </header>
      <nav className="tabs" role="tablist">
        {(["browse", "listings", "requests", "incoming"] as Tab[]).concat(me?.role === "admin" ? ["admin"] : []).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {{ browse: "All tools", listings: "My listings", requests: "My requests", incoming: "Incoming requests", admin: "Admin" }[t]}
          </button>
        ))}
      </nav>
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : tab === "browse" ? (
        <Browse />
      ) : tab === "listings" ? (
        <MyListings />
      ) : tab === "requests" ? (
        <MyRequests />
      ) : tab === "incoming" ? (
        <Incoming />
      ) : (
        <Admin />
      )}
    </main>
  );
}

function Browse() {
  const opts = useQuery(api.tools.options);
  const [category, setCategory] = useState("");
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState<Id<"tools"> | null>(null);
  const [dates, setDates] = useState({ start: "", end: "" });
  const [msg, setMsg] = useState("");

  return (
    <section className="stack">
      <div className="row">
        <label>Category </label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All</option>
          {opts?.categories.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      {msg && <p className="muted">{msg}</p>}
      <ul className="grid">
        {tools?.map((t) => (
          <li key={t._id} className="card">
            <span className="name">{t.name}</span>
            <span className="tag">{t.category}</span>
            <span className="muted">{t.condition} · {t.availability}</span>
            {t.trustedLender && <span className="badge">★ Trusted Lender</span>}
            <span>{t.description}</span>
            {!t.isMine && (open === t._id ? (
              <form
                className="stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await request({ toolId: t._id, startDate: dates.start, endDate: dates.end });
                    setMsg(`Request sent for ${t.name}.`);
                    setOpen(null);
                  } catch (err) {
                    setMsg(errorText(err));
                  }
                }}
              >
                <input type="date" required value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} />
                <input type="date" required value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} />
                <button className="primary">Send request</button>
              </form>
            ) : (
              <button onClick={() => setOpen(t._id)}>Request to borrow</button>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

const emptyTool = { name: "", category: "power tools", condition: "good", description: "" };

function MyListings() {
  const opts = useQuery(api.tools.options);
  const tools = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [form, setForm] = useState(emptyTool);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const [msg, setMsg] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editing) await update({ toolId: editing, ...form });
      else await create(form);
      setForm(emptyTool);
      setEditing(null);
      setMsg("Saved.");
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  return (
    <section className="stack">
      <form className="stack card" onSubmit={submit}>
        <strong>{editing ? "Edit listing" : "List a tool"}</strong>
        <input placeholder="Name" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {opts?.categories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })}>
          {opts?.conditions.map((c) => <option key={c}>{c}</option>)}
        </select>
        <textarea placeholder="Short description" required maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <div className="row">
          <button className="primary">{editing ? "Save changes" : "List tool"}</button>
          {editing && <button type="button" onClick={() => { setEditing(null); setForm(emptyTool); }}>Cancel</button>}
        </div>
        {msg && <span className="muted">{msg}</span>}
      </form>
      <ul className="grid">
        {tools?.map((t) => (
          <li key={t._id} className="card">
            <span className="name">{t.name}</span>
            <span className="tag">{t.category}</span>
            <span className="muted">{t.condition}</span>
            <div className="row">
              <button onClick={() => { setEditing(t._id); setForm({ name: t.name, category: t.category, condition: t.condition, description: t.description }); }}>Edit</button>
              <button className="danger" onClick={() => remove({ toolId: t._id }).catch((err) => setMsg(errorText(err)))}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LoanTable({ loans, actions, who }: { loans: LoanRow[] | undefined; actions: (l: LoanRow) => React.ReactNode; who: "borrower" | "lender" | "both" }) {
  if (!loans) return <p className="muted">Loading…</p>;
  if (loans.length === 0) return <p className="muted">Nothing here yet.</p>;
  return (
    <table>
      <thead>
        <tr><th>Tool</th>{who !== "lender" && <th>Lender</th>}{who !== "borrower" && <th>Borrower</th>}<th>Dates</th><th>Status</th><th>Automation</th><th /></tr>
      </thead>
      <tbody>
        {loans.map((l) => (
          <tr key={l._id}>
            <td>{l.toolName}</td>
            {who !== "lender" && <td>{l.lenderName}</td>}
            {who !== "borrower" && <td>{l.borrowerName}</td>}
            <td>{l.startDate} → {l.endDate}</td>
            <td>{l.status}</td>
            <td><Activity loan={l} /></td>
            <td className="row">{actions(l)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  return <LoanTable who="borrower" loans={loans} actions={(l) => l.status === "pending" && <button onClick={() => cancel({ loanId: l._id })}>Cancel</button>} />;
}

function Incoming() {
  const loans = useQuery(api.loans.incoming);
  const decide = useMutation(api.loans.decide);
  const returned = useMutation(api.loans.markReturned);
  const [msg, setMsg] = useState("");
  const run = (p: Promise<unknown>) => p.catch((err) => setMsg(errorText(err)));
  return (
    <section className="stack">
      {msg && <p className="error">{msg}</p>}
      <LoanTable
        who="lender"
        loans={loans}
        actions={(l) => (
          <>
            {l.status === "pending" && (
              <>
                <button onClick={() => run(decide({ loanId: l._id, decision: "approved" }))}>Approve</button>
                <button className="danger" onClick={() => run(decide({ loanId: l._id, decision: "declined" }))}>Decline</button>
              </>
            )}
            {l.status === "approved" && <button onClick={() => run(returned({ loanId: l._id }))}>Mark returned</button>}
          </>
        )}
      />
    </section>
  );
}

function Admin() {
  const loans = useQuery(api.loans.all);
  const users = useQuery(api.users.listForAdmin);
  const tools = useQuery(api.tools.list, {});
  const setTrusted = useMutation(api.users.setTrustedLender);
  const remove = useMutation(api.tools.remove);
  return (
    <section className="stack">
      <h3>All loans</h3>
      <LoanTable who="both" loans={loans} actions={() => null} />
      <h3>Listings</h3>
      <ul className="grid">
        {tools?.map((t) => (
          <li key={t._id} className="card">
            <span className="name">{t.name}</span>
            <span className="muted">{t.availability}</span>
            <button className="danger" onClick={() => remove({ toolId: t._id })}>Remove listing</button>
          </li>
        ))}
      </ul>
      <h3>Lenders</h3>
      <table>
        <tbody>
          {users?.map((u) => (
            <tr key={u._id}>
              <td>{u.name}</td>
              <td>{u.role}</td>
              <td>
                <label className="row">
                  <input type="checkbox" checked={u.trustedLender} onChange={(e) => setTrusted({ userId: u._id, trusted: e.target.checked })} />
                  Trusted Lender
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
