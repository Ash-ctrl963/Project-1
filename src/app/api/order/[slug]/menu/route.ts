import { db } from "@/db/client";
import { restaurants } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getPublicMenu } from "@/lib/guest/menu";
import { apiError, apiSuccess } from "@/lib/http";

interface Params {
  params: Promise<{ slug: string }>;
}

/**
 * Public, unauthenticated menu read for the guest ordering surface. Takes
 * only the restaurant's public slug -- no table token needed, since the
 * menu itself isn't table-specific (see ARCHITECTURE.md: the menu belongs
 * to the restaurant, not a branch or table).
 */
export async function GET(_request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const [restaurant] = await db
    .select({ id: restaurants.id, isActive: restaurants.isActive })
    .from(restaurants)
    .where(eq(restaurants.slug, params.slug))
    .limit(1);

  if (!restaurant || !restaurant.isActive) {
    return apiError(404, "Restaurant not found");
  }

  const categories = await getPublicMenu(restaurant.id);
  return apiSuccess({ categories });
}
