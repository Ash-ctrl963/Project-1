import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Next 15+ delivers `params` to pages and route handlers as a Promise.
 * Reading `params.x` synchronously yields undefined, which for a token route
 * silently becomes a 404 (this actually happened to the Phase 11 pages and
 * was only caught by a live run). Static guard: every dynamic page/route must
 * type its params as a Promise.
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const full = path.join(dir, n);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("dynamic route params are typed as Promises", () => {
  const root = path.resolve(__dirname, "../../src/app");
  const files = walk(root).filter(
    (f) => /[\\/]\[[^\]]+\][\\/]/.test(f) && /(page|route)\.tsx?$/.test(f)
  );

  it("finds dynamic routes", () => expect(files.length).toBeGreaterThan(15));

  for (const file of files) {
    it(path.relative(root, file), () => {
      const src = readFileSync(file, "utf8");
      if (!/params/.test(src)) return;
      expect(src, "params must be `Promise<{...}>`").not.toMatch(/params\s*:\s*\{/);
    });
  }
});
