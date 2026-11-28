import { assert, assertEquals } from "@std/assert";
import { handle, type AppDeps } from "../_shared/app.ts";
import { MemoryDb } from "../_shared/db.ts";
import { sha256Hex } from "../_shared/receipt_dupes.ts";

function deps(extra: Partial<AppDeps> = {}): AppDeps {
  return { db: extra.db ?? new MemoryDb(), env: extra.env, fetch: extra.fetch, now: extra.now };
}

function call(d: AppDeps, path: string, init: RequestInit = {}): Promise<Response> {
  return handle(new Request(`http://local${path}`, init), d);
}

async function user(d: AppDeps): Promise<string> {
  await d.db.users.insertOne({
    user_id: "user_ada", email: "ada@example.com", is_demo: false,
    trial_started_at: "2026-11-01T00:00:00.000Z", trial_ends_at: "2026-12-01T00:00:00.000Z",
  });
  await d.db.user_sessions.insertOne({ session_token: "tok-user_ada", user_id: "user_ada", expires_at: "2099-01-01T00:00:00.000Z" });
  return "tok-user_ada";
}

const auth = (token: string, init: RequestInit = {}): RequestInit =>
  ({ ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) } });

const fuel = {
  date: "2026-04-02", amount: 63.4, category: "fuel", merchant: "Northside Servo",
  liters: 42.1, pump: "4", txn_time: "07:10", tax_treatment: "inclusive",
};

Deno.test("expense create and update flag a repeat and still save", async () => {
  const d = deps();
  const token = await user(d);
  const first = await call(d, "/api/expenses", auth(token, { method: "POST", body: JSON.stringify(fuel) }));
  assertEquals(first.status, 200);
  const saved = await first.json();
  assertEquals(saved.amount_cents, 6340);
  assertEquals(saved.duplicate, null);

  const again = await call(d, "/api/expenses", auth(token, {
    method: "POST",
    body: JSON.stringify({ ...fuel, txn_time: "07:14" }),
  }));
  assertEquals(again.status, 200);
  const dupe = await again.json();
  assertEquals(dupe.duplicate.level, "likely");
  assertEquals(dupe.duplicate.reason, "amount_date_merchant_time");
  assertEquals((await d.db.expenses.find({ profile_id: "user_ada" }).toList()).length, 2);

  const distinct = await call(d, "/api/expenses", auth(token, {
    method: "POST",
    body: JSON.stringify({ ...fuel, txn_time: "07:28", pump: "9" }),
  }));
  assertEquals(distinct.status, 200);
  assertEquals((await distinct.json()).duplicate, null);

  const edited = await call(d, `/api/expenses/${dupe.id}`, auth(token, {
    method: "PUT",
    body: JSON.stringify({ txn_time: "07:40", pump: "2" }),
  }));
  assertEquals(edited.status, 200);
  assertEquals((await edited.json()).duplicate, null);

  const refund = await call(d, "/api/expenses", auth(token, {
    method: "POST",
    body: JSON.stringify({ ...fuel, amount: -63.4, merchant: "Northside Servo refund" }),
  }));
  assertEquals(refund.status, 200);
  assertEquals((await refund.json()).duplicate, null);
});

Deno.test("check does not save and the hosted /api/api path hits the same route", async () => {
  const d = deps();
  const token = await user(d);
  await call(d, "/api/expenses", auth(token, { method: "POST", body: JSON.stringify(fuel) }));
  const body = JSON.stringify({ ...fuel, txn_time: "07:14", keep_with: [] });
  const check = await call(d, "/api/expenses/check", auth(token, { method: "POST", body }));
  assertEquals(check.status, 200);
  const report = await check.json();
  assertEquals(report.level, "likely");
  assertEquals(report.match.merchant, "Northside Servo");
  assertEquals(report.duplicate.level, "likely");
  const hosted = await call(d, "/functions/v1/api/api/expenses/check", auth(token, { method: "POST", body }));
  assertEquals(hosted.status, 200);
  assertEquals((await hosted.json()).level, "likely");
  assertEquals((await d.db.expenses.find({ profile_id: "user_ada" }).toList()).length, 1);
});

Deno.test("an exact file skips the vision call and a second backfill changes nothing", async () => {
  let calls = 0;
  const d = deps({
    env: { ANTHROPIC_API_KEY: "sk" },
    fetch: () => {
      calls++;
      return Promise.resolve(new Response("{}", { status: 500 }));
    },
  });
  const token = await user(d);
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const image = btoa(String.fromCharCode(...bytes));
  const created = await (await call(d, "/api/expenses", auth(token, {
    method: "POST",
    body: JSON.stringify({
      ...fuel, receipt_image: image, merchant: "Example Mart", category: "other", amount: 10,
    }),
  }))).json();
  assertEquals(created.image_sha256, await sha256Hex(bytes));
  assertEquals(calls, 0);

  const scan = await call(d, "/functions/v1/api/api/receipts/scan", auth(token, {
    method: "POST",
    body: JSON.stringify({ image_base64: `data:image/jpeg;base64,${image}` }),
  }));
  assertEquals(scan.status, 200);
  const skipped = await scan.json();
  assertEquals(skipped.scan_skipped, true);
  assertEquals(skipped.merchant, "Example Mart");
  assertEquals(skipped.duplicate.reason, "exact_image");
  assertEquals(calls, 0);

  const once = await (await call(d, "/api/expenses/backfill", auth(token, { method: "POST", body: "{}" }))).json();
  const twice = await (await call(d, "/api/expenses/backfill", auth(token, { method: "POST", body: "{}" }))).json();
  assertEquals(twice.updated, 0);
  assertEquals(twice.unchanged, once.unchanged);
});
