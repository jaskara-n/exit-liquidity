import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "./schema.ts";

// PGlite is Postgres compiled to WebAssembly: the real SQL runs, in memory.
describe("migrations", () => {
  it("apply cleanly and match the schema", async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema });
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
    });

    await db.insert(schema.wallets).values({ address: "W".repeat(44) });
    const [plan] = await db
      .insert(schema.autoPlans)
      .values({
        walletAddress: "W".repeat(44),
        mint: "M".repeat(44),
        symbol: "MEME",
        decimals: 6,
        outputMint: "U".repeat(44),
        planAddress: "P".repeat(44),
        ownerInputAccount: "I".repeat(44),
        ownerOutputAccount: "O".repeat(44),
        sizeLimitRaw: "123456789012345678901234567890",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
        status: "active",
        liquidityBaselineUsd: "12345.67",
      })
      .returning();
    assert.ok(plan?.id);

    await db.insert(schema.autoPlanParts).values({
      planId: plan.id,
      partIndex: 0,
      amountRaw: "1000",
      minOutRaw: "7",
      lowestPrice: "0.007",
      dueAt: new Date(),
    });
    const parts = await db
      .select()
      .from(schema.autoPlanParts)
      .where(eq(schema.autoPlanParts.planId, plan.id));
    assert.equal(parts[0]?.status, "scheduled");

    // Deleting the wallet removes its plans and parts.
    await db.delete(schema.wallets);
    assert.equal((await db.select().from(schema.autoPlanParts)).length, 0);
    await client.close();
  });
});
