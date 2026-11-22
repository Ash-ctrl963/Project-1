import { notFound, redirect } from "next/navigation";
import { OrderNotFoundError } from "@/lib/orders/service";
import { getPostOrderReviewPlan } from "@/lib/reviews/service";
import { trackingTokenSchema } from "@/lib/validation/orders";

export const dynamic = "force-dynamic";

/**
 * Post-order thank-you page: payment verified (or meal served) -> thanks ->
 * review. If the restaurant enabled "send guests to review right after
 * ordering", the guest skips this page and goes straight to the review route,
 * which validates and redirects to the restaurant's external review app.
 * Otherwise only reachable meaningfully for an eligible order; anything else
 * is sent back to the live tracking page.
 */
export default async function ThanksPage({
  params: paramsPromise,
}: {
  params: Promise<{ trackingToken: string }>;
}) {
  const params = await paramsPromise;
  const token = trackingTokenSchema.safeParse(params.trackingToken);
  if (!token.success) notFound();

  let plan;
  try {
    plan = await getPostOrderReviewPlan(token.data);
  } catch (err) {
    if (err instanceof OrderNotFoundError) notFound();
    throw err;
  }
  if (plan.autoRedirect) redirect(`/order/track/${token.data}/review`);
  if (!plan.eligible) redirect(`/order/track/${token.data}`);

  return (
    <main className="flex min-h-screen items-center justify-center bg-paper px-6 font-sans">
      <div className="w-full max-w-sm rounded-lg border border-line bg-white p-6 text-center">
        <h1 className="mb-2 font-display text-2xl text-ink">Thank you!</h1>
        <p className="mb-6 text-sm text-slate">
          Order #{plan.orderNumber} is confirmed. We hope you enjoy it.
        </p>
        <a
          href={`/order/track/${token.data}/review`}
          className="mb-3 block rounded-md bg-accent px-4 py-3 text-sm font-medium text-white"
        >
          Leave a review
        </a>
        <a href={`/order/track/${token.data}`} className="text-sm text-slate underline underline-offset-2">
          Back to my order
        </a>
      </div>
    </main>
  );
}
