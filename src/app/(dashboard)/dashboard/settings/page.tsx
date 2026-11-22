import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { getReviewSettings } from "@/lib/reviews/service";
import { ReviewSettings } from "@/components/settings/ReviewSettings";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);

  if (!MANAGEMENT_ROLES.includes(context!.membership.role)) {
    return (
      <div>
        <h1 className="mb-1 font-display text-3xl text-ink">Settings</h1>
        <p className="font-sans text-slate">Settings are limited to owners and managers.</p>
      </div>
    );
  }

  const review = await getReviewSettings(context!.restaurant.id);
  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Settings</h1>
      <p className="mb-8 font-sans text-slate">Restaurant-wide options.</p>
      <ReviewSettings initialUrl={review.reviewUrl} initialRedirect={review.redirectOnOrder} signed={Boolean(process.env.REVIEW_LINK_SIGNING_SECRET)} />
    </div>
  );
}
