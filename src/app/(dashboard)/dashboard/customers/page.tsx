import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { listCustomers } from "@/lib/customers/service";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { CustomersTable } from "@/components/customers/CustomersTable";

export const dynamic = "force-dynamic";

export default async function CustomersPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);

  if (!MANAGEMENT_ROLES.includes(context!.membership.role)) {
    return (
      <div>
        <h1 className="mb-1 font-display text-3xl text-ink">Customers</h1>
        <p className="font-sans text-slate">Customer data is limited to owners and managers.</p>
      </div>
    );
  }

  const customers = await listCustomers(context!.restaurant.id, { sort: "recent" });
  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Customers</h1>
      <p className="mb-8 font-sans text-slate">
        Guests who left a phone number at checkout. Spend and repeat status come straight from
        their orders.
      </p>
      <CustomersTable initial={JSON.parse(JSON.stringify(customers))} />
    </div>
  );
}
