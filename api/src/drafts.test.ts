// Deleting several drafts at once from the lists of sales and purchases.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
});
afterAll(stopApp);

describe.each([
  { module: "sales", type: "quote", other: "order", parties: "/sales/customers", party: "customerId" },
  { module: "purchases", type: "order", other: "invoice", parties: "/purchases/suppliers", party: "supplierId" },
])("drafts of $module", ({ module, type, other, parties, party }) => {
  const path = `/${module}/documents`;
  const draft = async (t = type) => {
    const partyId = (await admin.get(parties)).data.items[0].id;
    const r = await admin.post(path, { type: t, [party]: partyId, date: "2026-05-04", lines: [{ variantId: null, description: "Divers", quantity: 1_000, unitPrice: 10_000, discountBp: 0, taxBp: 1900, fodec: false }] });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    return r.data.id as number;
  };
  const status = async (id: number) => (await admin.get(`${path}/${id}`)).status;

  it("deletes those ticked, even if one is already gone", async () => {
    const [a, b, gone, kept] = [await draft(), await draft(), await draft(), await draft()];
    await admin.del(`${path}/${gone}`);
    const r = await admin.post(`${path}/delete`, { ids: [a, b, gone] });
    expect(r).toMatchObject({ status: 200, data: { deleted: 2 } });
    expect([await status(a), await status(b), await status(kept)]).toEqual([404, 404, 200]);
  });

  it("deletes none when one was validated meanwhile", async () => {
    const [a, b] = [await draft(), await draft()];
    expect((await admin.post(`${path}/${b}/validate`)).status).toBe(200);
    const r = await admin.post(`${path}/delete`, { ids: [a, b] });
    expect(r.status).toBe(409);
    expect(r.data.error.message).toMatch(/Rien n'a été supprimé/);
    expect([await status(a), await status(b)]).toEqual([200, 200]);
  });

  it("needs the right to edit every document of the selection", async () => {
    const [mine, notMine] = [await draft(), await draft(other)];
    const role = await admin.post("/core/roles", { name: `Brouillons ${module}`, permissions: [`${module}.${type}.view`, `${module}.${type}.edit`, `${module}.${other}.view`] });
    expect(role.status, JSON.stringify(role.data)).toBe(201);
    const user = await admin.post("/core/users", { username: `d${module}`, name: "D", roleIds: [role.data.id], password: "drafts-pass-123" });
    expect(user.status).toBe(201);
    const d = await session(`d${module}`, "drafts-pass-123");
    expect((await d.post(`${path}/delete`, { ids: [mine, notMine] })).status).toBe(403);
    expect(await status(mine)).toBe(200);
    expect((await d.post(`${path}/delete`, { ids: [mine] })).data).toEqual({ deleted: 1 });
  });

  it("refuses an empty selection", async () => expect((await admin.post(`${path}/delete`, { ids: [] })).status).toBe(422));
});
