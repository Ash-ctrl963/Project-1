import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

describe("password hashing", () => {
  it("hashes a password to something other than the plaintext", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).not.toBe("correct horse battery staple");
    expect(hash.startsWith("$2")).toBe(true); // bcrypt identifier
  });

  it("verifies a matching password", async () => {
    const hash = await hashPassword("SuperSecret123!");
    await expect(verifyPassword("SuperSecret123!", hash)).resolves.toBe(true);
  });

  it("rejects a non-matching password", async () => {
    const hash = await hashPassword("SuperSecret123!");
    await expect(verifyPassword("wrong-password", hash)).resolves.toBe(false);
  });

  it("produces a different hash each time (random salt)", async () => {
    const [a, b] = await Promise.all([
      hashPassword("SuperSecret123!"),
      hashPassword("SuperSecret123!"),
    ]);
    expect(a).not.toBe(b);
  });
});
