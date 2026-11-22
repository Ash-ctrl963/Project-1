export const ACCESS_COOKIE_NAME = "rp_access_token";
export const REFRESH_COOKIE_NAME = "rp_refresh_token";

export function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
