/**
 * Fetches the API's OpenAPI document and generates `src/lib/api/types.ts`.
 * The recursive contacts filter DSL (`filterNode`, a `z.lazy`) is emitted as a
 * `$ref` to a component the generator never registers; those dangling refs are
 * replaced with an open schema here so the rest of the document generates.
 * The DSL itself is typed by hand in `src/features/contacts/filter-dsl.ts`.
 */
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const base = (process.env.API_INTERNAL_URL ?? "http://localhost:3011").replace(/\/$/, "");
const res = await fetch(`${base}/v1/openapi.json`);
if (!res.ok) throw new Error(`GET ${base}/v1/openapi.json → ${res.status}`);
const doc = await res.json();
const known = new Set(Object.keys(doc.components?.schemas ?? {}));

let patched = 0;
const walk = (node) => {
  if (Array.isArray(node)) return node.map(walk);
  if (node && typeof node === "object") {
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/components/schemas/")) {
      const name = node.$ref.slice("#/components/schemas/".length);
      if (!known.has(name)) {
        patched += 1;
        return { description: `Recursive schema (${name}); see filter-dsl.ts` };
      }
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
  }
  return node;
};
const out = walk(doc);
const dir = await mkdtemp(join(tmpdir(), "aoe-openapi-"));
const file = join(dir, "openapi.json");
await writeFile(file, JSON.stringify(out));
execFileSync("npx", ["openapi-typescript", file, "-o", "src/lib/api/types.ts"], { stdio: "inherit" });
console.log(`generated types from ${Object.keys(doc.paths).length} paths (${patched} dangling refs replaced)`);
