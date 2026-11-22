"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS: { label: string; href: string }[] = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Orders", href: "/dashboard/orders" },
  { label: "Tables", href: "/dashboard/tables" },
  { label: "Menu", href: "/dashboard/menu" },
  { label: "Coupons", href: "/dashboard/coupons" },
  { label: "Customers", href: "/dashboard/customers" },
  { label: "Analytics", href: "/dashboard/analytics" },
  { label: "Insights", href: "/dashboard/insights" },
  { label: "Staff", href: "/dashboard/staff" },
  { label: "Settings", href: "/dashboard/settings" },
];

// Only routes with a real page behind them are clickable this phase; the
// rest render as visibly inert so the full intended nav is legible without
// pretending unbuilt sections work.
const BUILT_ROUTES = new Set([
  "/dashboard",
  "/dashboard/orders",
  "/dashboard/tables",
  "/dashboard/menu",
  "/dashboard/coupons",
  "/dashboard/customers",
  "/dashboard/analytics",
  "/dashboard/insights",
]);

export function DashboardNav() {
  const pathname = usePathname();

  return (
    <nav className="space-y-1 font-sans text-sm">
      {NAV_ITEMS.map((item) => {
        const isActive = pathname === item.href;
        const isBuilt = BUILT_ROUTES.has(item.href);

        if (!isBuilt) {
          return (
            <div
              key={item.href}
              className="flex items-center justify-between rounded-md px-3 py-2 text-slate-light"
            >
              <span>{item.label}</span>
              <span className="text-xs">soon</span>
            </div>
          );
        }

        return (
          <Link
            key={item.href}
            href={item.href}
            className={`block rounded-md px-3 py-2 ${
              isActive ? "bg-accent-dim text-accent-deep" : "text-slate hover:bg-paper"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
