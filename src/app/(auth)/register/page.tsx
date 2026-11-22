"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AuthShell } from "@/components/AuthShell";
import { Field } from "@/components/Field";

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    password: "",
    restaurantName: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function update<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = await res.json();

      if (!res.ok) {
        const issue = body.error?.issues?.[0]?.message;
        setError(issue ?? body.error?.message ?? "Couldn't create your account.");
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell eyebrow="Get started" title="Set up your restaurant">
      <form onSubmit={handleSubmit} noValidate>
        <Field
          label="Restaurant name"
          required
          value={form.restaurantName}
          onChange={(e) => update("restaurantName", e.target.value)}
        />
        <Field
          label="Your full name"
          required
          value={form.fullName}
          onChange={(e) => update("fullName", e.target.value)}
        />
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={form.email}
          onChange={(e) => update("email", e.target.value)}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          value={form.password}
          onChange={(e) => update("password", e.target.value)}
        />

        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-md bg-ink px-4 py-2.5 font-sans text-sm font-medium text-paper transition-colors hover:bg-accent-deep disabled:opacity-50"
        >
          {submitting ? "Creating account…" : "Create restaurant account"}
        </button>
      </form>

      <p className="mt-6 font-sans text-sm text-slate">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-accent underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
