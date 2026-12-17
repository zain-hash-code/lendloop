"use client";

import Link from "next/link";
import { SignInButton, SignedIn, SignedOut, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";

export default function Home() {
  const tools = useQuery(api.tools.publicAvailable);

  return (
    <main className="wrap">
      <header className="top">
        <strong className="brand">LendLoop</strong>
        <SignedIn>
          <UserButton />
        </SignedIn>
      </header>

      <section className="hero">
        <h1>Borrow what you need. Lend what you don&apos;t.</h1>
        <p className="muted">A tool-lending board for your neighbourhood.</p>
        <SignedOut>
          <SignInButton mode="modal" forceRedirectUrl="/dashboard">
            <button className="primary">Sign in to lend or borrow</button>
          </SignInButton>
        </SignedOut>
        <SignedIn>
          <Link className="primary" href="/dashboard">
            Open your dashboard
          </Link>
        </SignedIn>
      </section>

      <section>
        <h2>Available now</h2>
        {tools === undefined ? (
          <p className="muted">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="muted">No tools listed yet.</p>
        ) : (
          <ul className="grid">
            {tools.map((t) => (
              <li key={t._id} className="card">
                <span className="name">{t.name}</span>
                <span className="tag">{t.category}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
