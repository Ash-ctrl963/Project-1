import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { listBranches } from "@/lib/branches/service";
import { listTables } from "@/lib/tables/service";
import { buildOrderingUrl } from "@/lib/tables/tokens";
import { TablesManager } from "@/components/tables/TablesManager";

export default async function TablesPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);
  const restaurant = context!.restaurant;
  const role = context!.membership.role;

  const [branches, tableRows] = await Promise.all([
    listBranches(restaurant.id),
    listTables(restaurant.id),
  ]);

  const tables = tableRows.map((row) => ({
    ...row.table,
    orderingUrl: row.activeToken ? buildOrderingUrl(restaurant.slug, row.activeToken.token) : null,
  }));

  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Tables</h1>
      <p className="mb-8 font-sans text-slate">
        Create tables, assign them to a branch, and generate the QR code each one uses
        for guest ordering.
      </p>

      <TablesManager initialBranches={branches} initialTables={tables} role={role} />
    </div>
  );
}
