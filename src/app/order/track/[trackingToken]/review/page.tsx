import { notFound, redirect } from "next/navigation";
import { OrderNotFoundError } from "@/lib/orders/service";
import { resolveReviewDestination } from "@/lib/reviews/service";
import { trackingTokenSchema } from "@/lib/validation/orders";

export const dynamic = "force-dynamic";

/**
 * "Leave a review" target. Redirects to the restaurant's configured external
 * review app, or shows an honest placeholder when none is set. The redirect
 * destination comes only from the restaurant's stored (validated) URL.
 */
export default async function ReviewPage({
  params: paramsPromise,
}: {
  params: Promise<{ trackingToken: string }>;
}) {
  const params = await paramsPromise;
  const token = trackingTokenSchema.safeParse(params.trackingToken);
  if (!token.success) notFound();

  let destination;
  try {
    destination = await resolveReviewDestination(token.data);
  } catch (err) {
    if (err instanceof OrderNotFoundError) notFound();
    throw err;
  }

  if (destination.kind === "external") redirect(destination.url);
  if (destination.kind === "not_eligible") redirect(`/order/track/${token.data}`);

  return (
    <main className="flex min-h-screen items-center justify-center bg-paper px-6 font-sans">
      <div className="w-full max-w-sm rounded-lg border border-line bg-white p-6 text-center">
        <h1 className="mb-2 font-display text-2xl text-ink">Reviews are coming soon</h1>
        <p className="mb-6 text-sm text-slate">
          This restaurant hasn&rsquo;t set up its review page yet. Thanks for ordering with us.
        </p>
        <a href={`/order/track/${token.data}`} className="text-sm text-slate underline underline-offset-2">
          Back to my order
        </a>
      </div>
    </main>
  );
}
