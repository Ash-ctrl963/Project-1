import { resolveTableByToken, InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { getPublicMenu } from "@/lib/guest/menu";
import { isRazorpayConfigured } from "@/lib/payments/razorpay";
import { shouldRedirectOnOrder } from "@/lib/reviews/service";
import { GuestOrderApp } from "@/components/order/GuestOrderApp";

interface Props {
  params: Promise<{ slug: string; tableToken: string }>;
}

// This page deliberately re-resolves the token server-side on every load
// (rather than trusting anything cached client-side) -- the same defensive
// posture as the cart pricing endpoint re-validating it on every request.
export const dynamic = "force-dynamic";

export default async function GuestOrderPage({ params: paramsPromise }: Props) {
  const params = await paramsPromise;
  try {
    const { restaurant, branch, table } = await resolveTableByToken(
      params.slug,
      params.tableToken
    );
    const rawCategories = await getPublicMenu(restaurant.id);

    // Flattened to plain, primitive-only fields before crossing the
    // server/client component boundary -- the raw Drizzle rows carry Date
    // fields (createdAt/updatedAt) and columns the guest UI has no use for,
    // the same trimming MenuManager's admin props already do.
    const categories = rawCategories.map((c) => ({
      id: c.category.id,
      name: c.category.name,
      description: c.category.description,
      items: c.items.map((entry) => ({
        id: entry.item.id,
        categoryId: entry.item.categoryId,
        name: entry.item.name,
        description: entry.item.description,
        priceCents: entry.item.priceCents,
        imageUrl: entry.item.imageUrl,
        isVegetarian: entry.item.isVegetarian,
        dietaryTags: entry.item.dietaryTags,
        isAvailable: entry.item.isAvailable,
        isPopular: entry.item.isPopular,
        prepTimeMinutes: entry.item.prepTimeMinutes,
        variants: entry.variants.map((v) => ({
          id: v.id,
          name: v.name,
          priceCents: v.priceCents,
          isDefault: v.isDefault,
        })),
        addons: entry.addons.map((a) => ({ id: a.id, name: a.name, priceCents: a.priceCents })),
      })),
    }));

    return (
      <GuestOrderApp
        slug={restaurant.slug}
        tableToken={params.tableToken}
        restaurantName={restaurant.name}
        branchName={branch.name}
        tableName={table.name}
        initialCategories={categories}
        paymentsEnabled={isRazorpayConfigured()}
        reviewAfterOrder={shouldRedirectOnOrder(restaurant)}
      />
    );
  } catch (err) {
    if (err instanceof InvalidOrderingLinkError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-paper px-6 font-sans">
          <div className="max-w-sm text-center">
            <h1 className="mb-2 font-display text-2xl text-ink">This link isn&apos;t working</h1>
            <p className="text-slate">
              {err.message}. Please ask a staff member for a fresh QR code or link.
            </p>
          </div>
        </main>
      );
    }
    throw err;
  }
}
