import { describe, it, expect } from "vitest";
import { assertSecretsAcceptable } from "@/lib/auth/jwt";

const good = "x9Kp2mQ7vL4nR8sT1wY6zB3cD5fG0hJa-long-enough-random";
const good2 = "Zq8Wv3Ek7Rt1Yu5Io9Pa2Sd6Fg4Hj0Kl-another-long-random";

describe("production JWT secret validation", () => {
  it("accepts strong, distinct secrets", () => {
    expect(() =>
      assertSecretsAcceptable({ NODE_ENV: "production", JWT_ACCESS_SECRET: good, JWT_REFRESH_SECRET: good2 })
    ).not.toThrow();
  });
  it("rejects missing secrets in every environment", () => {
    expect(() => assertSecretsAcceptable({ NODE_ENV: "development" })).toThrow(/must both be set/);
  });
  it("rejects short secrets in production but not in development", () => {
    const env = { JWT_ACCESS_SECRET: "short", JWT_REFRESH_SECRET: "tiny" };
    expect(() => assertSecretsAcceptable({ ...env, NODE_ENV: "production" })).toThrow(/at least 32/);
    expect(() => assertSecretsAcceptable({ ...env, NODE_ENV: "development" })).not.toThrow();
  });
  it("rejects the .env.example placeholders", () => {
    expect(() =>
      assertSecretsAcceptable({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "replace-with-a-long-random-value",
        JWT_REFRESH_SECRET: good2,
      })
    ).toThrow(/placeholder/);
  });
  it("rejects identical access and refresh secrets", () => {
    expect(() =>
      assertSecretsAcceptable({ NODE_ENV: "production", JWT_ACCESS_SECRET: good, JWT_REFRESH_SECRET: good })
    ).toThrow(/different/);
  });
});
