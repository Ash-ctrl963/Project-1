"use client";

import { useState } from "react";
import type { Role, TableStatus } from "@/db/schema";

interface Branch {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
  isActive: boolean;
}

interface TableRow {
  id: string;
  restaurantId: string;
  branchId: string;
  name: string;
  capacity: number | null;
  section: string | null;
  status: TableStatus;
  isActive: boolean;
  orderingUrl: string | null;
}

const STATUS_OPTIONS: TableStatus[] = [
  "AVAILABLE",
  "OCCUPIED",
  "ORDERING",
  "ORDERED",
  "PREPARING",
  "READY",
  "BILL_REQUESTED",
  "COMPLETED",
];

const STATUS_STYLES: Record<TableStatus, string> = {
  AVAILABLE: "bg-accent-dim text-accent-deep",
  OCCUPIED: "bg-amber-100 text-amber-800",
  ORDERING: "bg-amber-100 text-amber-800",
  ORDERED: "bg-amber-100 text-amber-800",
  PREPARING: "bg-amber-100 text-amber-800",
  READY: "bg-blue-100 text-blue-800",
  BILL_REQUESTED: "bg-purple-100 text-purple-800",
  COMPLETED: "bg-line text-slate",
};

async function parseJson(res: Response) {
  const body = await res.json().catch(() => ({}));
  return body;
}

export function TablesManager({
  initialBranches,
  initialTables,
  role,
}: {
  initialBranches: Branch[];
  initialTables: TableRow[];
  role: Role;
}) {
  const [branches, setBranches] = useState<Branch[]>(initialBranches);
  const [tables, setTables] = useState<TableRow[]>(initialTables);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    initialBranches[0]?.id ?? ""
  );
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState<{ tableName: string; dataUrl: string; url: string } | null>(
    null
  );

  const canManageBranches = role === "RESTAURANT_OWNER" || role === "MANAGER";
  const canManageTables = canManageBranches || role === "RECEPTION";

  const [newBranchName, setNewBranchName] = useState("");
  const [newTable, setNewTable] = useState({ name: "", capacity: "", section: "" });
  const [submitting, setSubmitting] = useState(false);

  const visibleTables = tables.filter((t) => t.branchId === selectedBranchId);

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!newBranchName.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/branches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newBranchName.trim() }),
      });
      const body = await parseJson(res);
      if (!res.ok) {
        setError(body.error?.message ?? "Couldn't create the branch");
        return;
      }
      setBranches((b) => [...b, body.data.branch]);
      setSelectedBranchId(body.data.branch.id);
      setNewBranchName("");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateTable(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!newTable.name.trim() || !selectedBranchId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: selectedBranchId,
          name: newTable.name.trim(),
          capacity: newTable.capacity ? Number(newTable.capacity) : undefined,
          section: newTable.section.trim() || undefined,
        }),
      });
      const body = await parseJson(res);
      if (!res.ok) {
        setError(body.error?.message ?? "Couldn't create the table");
        return;
      }
      setTables((t) => [...t, body.data.table]);
      setNewTable({ name: "", capacity: "", section: "" });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusChange(tableId: string, status: TableStatus) {
    const res = await fetch(`/api/tables/${tableId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const body = await parseJson(res);
    if (!res.ok) {
      setError(body.error?.message ?? "Couldn't update the table's status");
      return;
    }
    setTables((all) => all.map((t) => (t.id === tableId ? body.data.table : t)));
  }

  async function handleToggleActive(tableId: string, isActive: boolean) {
    const res = await fetch(`/api/tables/${tableId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive }),
    });
    const body = await parseJson(res);
    if (!res.ok) {
      setError(body.error?.message ?? "Couldn't update the table");
      return;
    }
    setTables((all) => all.map((t) => (t.id === tableId ? body.data.table : t)));
  }

  async function handleRotateToken(tableId: string) {
    const res = await fetch(`/api/tables/${tableId}/rotate-token`, { method: "POST" });
    const body = await parseJson(res);
    if (!res.ok) {
      setError(body.error?.message ?? "Couldn't regenerate the QR code");
      return;
    }
    setTables((all) =>
      all.map((t) => (t.id === tableId ? { ...t, orderingUrl: body.data.orderingUrl } : t))
    );
  }

  async function handleShowQr(table: TableRow) {
    setError(null);
    const res = await fetch(`/api/tables/${table.id}/qr`);
    const body = await parseJson(res);
    if (!res.ok) {
      setError(body.error?.message ?? "Couldn't generate the QR code");
      return;
    }
    setCopied(false);
    setQr({ tableName: table.name, dataUrl: body.data.dataUrl, url: body.data.orderingUrl });
  }

  return (
    <div>
      {error && (
        <p role="alert" className="mb-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <label className="font-sans text-sm text-slate">
          Branch
          <select
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="ml-2 rounded-md border border-line bg-white px-2.5 py-1.5 font-sans text-sm text-ink"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>

        {canManageBranches && (
          <form onSubmit={handleCreateBranch} className="flex items-center gap-2">
            <input
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="New branch name"
              className="rounded-md border border-line bg-white px-2.5 py-1.5 font-sans text-sm"
            />
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md border border-line px-3 py-1.5 font-sans text-sm text-ink hover:bg-paper disabled:opacity-50"
            >
              + Branch
            </button>
          </form>
        )}
      </div>

      {canManageTables && selectedBranchId && (
        <form
          onSubmit={handleCreateTable}
          className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-white p-4"
        >
          <label className="font-sans text-sm text-slate">
            Table name
            <input
              value={newTable.name}
              onChange={(e) => setNewTable((f) => ({ ...f, name: e.target.value }))}
              placeholder="Table 1"
              required
              className="mt-1 block w-32 rounded-md border border-line px-2.5 py-1.5 font-sans text-sm"
            />
          </label>
          <label className="font-sans text-sm text-slate">
            Capacity
            <input
              type="number"
              min={1}
              value={newTable.capacity}
              onChange={(e) => setNewTable((f) => ({ ...f, capacity: e.target.value }))}
              placeholder="4"
              className="mt-1 block w-20 rounded-md border border-line px-2.5 py-1.5 font-sans text-sm"
            />
          </label>
          <label className="font-sans text-sm text-slate">
            Section
            <input
              value={newTable.section}
              onChange={(e) => setNewTable((f) => ({ ...f, section: e.target.value }))}
              placeholder="Indoor"
              className="mt-1 block w-32 rounded-md border border-line px-2.5 py-1.5 font-sans text-sm"
            />
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-ink px-4 py-1.5 font-sans text-sm font-medium text-paper hover:bg-accent-deep disabled:opacity-50"
          >
            Add table
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visibleTables.map((table) => (
          <div key={table.id} className="rounded-lg border border-line bg-white p-4">
            <div className="mb-2 flex items-start justify-between">
              <div>
                <p className="font-sans text-base font-medium text-ink">{table.name}</p>
                <p className="font-sans text-xs text-slate">
                  {table.section ?? "No section"}
                  {table.capacity ? ` · Seats ${table.capacity}` : ""}
                </p>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 font-sans text-xs ${STATUS_STYLES[table.status]}`}
              >
                {table.status.replace("_", " ")}
              </span>
            </div>

            {canManageTables && (
              <select
                value={table.status}
                onChange={(e) => handleStatusChange(table.id, e.target.value as TableStatus)}
                className="mb-3 w-full rounded-md border border-line bg-white px-2 py-1 font-sans text-xs"
              >
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s.replace("_", " ")}
                  </option>
                ))}
              </select>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleShowQr(table)}
                className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
              >
                View QR
              </button>
              {canManageBranches && (
                <button
                  onClick={() => handleRotateToken(table.id)}
                  className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                >
                  Regenerate QR
                </button>
              )}
              {canManageTables && (
                <button
                  onClick={() => handleToggleActive(table.id, !table.isActive)}
                  className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                >
                  {table.isActive ? "Deactivate" : "Reactivate"}
                </button>
              )}
            </div>
          </div>
        ))}

        {visibleTables.length === 0 && (
          <p className="font-sans text-sm text-slate">No tables in this branch yet.</p>
        )}
      </div>

      {qr && (
        <div
          className="fixed inset-0 flex items-center justify-center bg-ink/40 p-6"
          onClick={() => setQr(null)}
        >
          <div
            className="w-full max-w-xs rounded-lg bg-white p-6 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="mb-3 font-display text-lg text-ink">{qr.tableName}</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.dataUrl} alt={`QR code for ${qr.tableName}`} className="mx-auto mb-3" />
            <p className="mb-2 break-all font-sans text-xs text-slate">{qr.url}</p>
            <button
              onClick={() => {
                navigator.clipboard?.writeText(qr.url).then(
                  () => setCopied(true),
                  () => setCopied(false)
                );
              }}
              className="mb-3 font-sans text-xs text-accent-deep underline underline-offset-2"
            >
              {copied ? "Link copied" : "Copy link"}
            </button>
            <p className="mb-4 rounded-md bg-paper px-3 py-2 text-left font-sans text-xs text-slate">
              <span className="font-medium text-ink">NFC tag:</span> write this exact link to
              this table&rsquo;s tag as a URL/NDEF record (e.g. with the NFC Tools app). Each
              table has its own link, so use a separate tag per table. Regenerating the QR
              also invalidates the old tag &mdash; rewrite it.
            </p>
            <a
              href={qr.dataUrl}
              download={`${qr.tableName.replace(/\s+/g, "-").toLowerCase()}-qr.png`}
              className="mb-2 block rounded-md bg-ink px-4 py-2 font-sans text-sm text-paper hover:bg-accent-deep"
            >
              Download QR
            </a>
            <button
              onClick={() => setQr(null)}
              className="font-sans text-sm text-slate underline underline-offset-2"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
