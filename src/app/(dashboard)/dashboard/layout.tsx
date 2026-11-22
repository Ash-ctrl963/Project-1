import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { LogoutButton } from "@/components/LogoutButton";
import { DashboardNav } from "@/components/DashboardNav";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Authoritative check: re-verified against the database on every request,
  // independent of the middleware's cookie-signature redirect (see
  // src/middleware.ts for why that layer alone is not sufficient).
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const context = await getTenantContext(user.id);
  if (!context) redirect("/register");

  return (
    <div className="grid min-h-screen grid-cols-[220px_1fr]">
      <aside className="flex flex-col justify-between border-r border-line bg-white px-5 py-6">
        <div>
          <p className="mb-8 font-display text-lg italic text-ink">
            {context.restaurant.name}
          </p>
          <DashboardNav />
        </div>
        <div className="border-t border-line pt-4">
          <p className="font-sans text-sm text-ink">{user.fullName}</p>
          <p className="mb-3 font-sans text-xs text-slate-light">
            {context.membership.role.replace("_", " ")}
          </p>
          <LogoutButton />
        </div>
      </aside>
      <main className="px-10 py-8">{children}</main>
    </div>
  );
}
