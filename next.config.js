/** @type {import('next').NextConfig} */

// Content-Security-Policy. Production only: Next's dev server needs
// 'unsafe-eval' for hot reload, which we don't want to ship.
//  - script-src keeps 'unsafe-inline' because Next injects inline bootstrap
//    scripts and a nonce-based CSP needs per-request middleware plumbing;
//    everything else is locked down (no eval, no object/embed, no foreign
//    framing, forms and base URI pinned to self).
//  - Razorpay's checkout script, frame and API are the only third-party
//    origins allowed (online payments). Item images may come from any https
//    host because owners paste their own image URLs.
const razorpay = ["https://checkout.razorpay.com", "https://api.razorpay.com"];
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${razorpay[0]}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  `connect-src 'self' https://*.razorpay.com`,
  `frame-src ${razorpay.join(" ")}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(process.env.NODE_ENV === "production"
    ? [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "Content-Security-Policy", value: csp },
      ]
    : []),
];

const nextConfig = {
  reactStrictMode: true,
  // Don't advertise the framework.
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // API responses carry per-user data: never let a shared cache keep them.
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

module.exports = nextConfig;
