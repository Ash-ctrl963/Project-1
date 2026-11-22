import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { listOrders } from "@/lib/orders/service";
import { listTables } from "@/lib/tables/service";
import { listStaffRequests } from "@/lib/staffRequests/service";
import { StaffRequestsPanel } from "@/components/orders/StaffRequestsPanel";
import { OrdersBoard } from "@/components/orders/OrdersBoard";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);
  const restaurant = context!.restaurant;
  const role = context!.membership.role;

  const [orders, tables, staffRequests] = await Promise.all([
    listOrders(restaurant.id),
    listTables(restaurant.id),
    listStaffRequests(restaurant.id),
  ]);

  // Resolved server-side so each order card can show "Table 7" without the
  // client fetching the table list separately.
  const tableNames: Record<string, string> = {};
  for (const entry of tables) {
    tableNames[entry.table.id] = entry.table.name;
  }

  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Orders</h1>
      <p className="mb-8 font-sans text-slate">
        Live orders from every table. New ones arrive automatically — no need to refresh.
      </p>

      {role !== "KITCHEN" && (
        <StaffRequestsPanel initialRequests={JSON.parse(JSON.stringify(staffRequests))} />
      )}

      <OrdersBoard
        initialOrders={JSON.parse(JSON.stringify(orders))}
        role={role}
        tableNames={tableNames}
      />
    </div>
  );
}
