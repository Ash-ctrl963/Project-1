import { NextResponse, type NextRequest } from "next/server";
import { verifyAccessToken } from "@/lib/auth/jwt";
import { ACCESS_COOKIE_NAME } from "@/lib/auth/cookies";

const PROTECTED_PREFIXES = ["/dashboard"];
const AUTH_PAGES = ["/login", "/register"];

async function hasValidAccessToken(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get(ACCESS_COOKIE_NAME)?.value;
  if (!token) return false;
  try {
    await verifyAccessToken(token);
    return true;
  } catch {
    return false;
  }
}

/**
 * This is a UX redirect layer only -- it saves a logged-out user a round
 * trip to a page that will immediately bounce them, and saves a logged-in
 * user from re-seeing the login form. It is NOT the authorization boundary:
 * every dashboard server component and API route re-verifies the user (and,
 * for tenant data, the Membership) against the database on every request,
 * because a signature-valid access token can still belong to a deactivated
 * account or a since-revoked role, and this layer has no way to know that.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isValid = await hasValidAccessToken(request);

  if (PROTECTED_PREFIXES.some((p) => pathname.startsWith(p)) && !isValid) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (AUTH_PAGES.includes(pathname) && isValid) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/login", "/register"],
};
