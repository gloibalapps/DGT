import { api } from "@/src/api";

export type UndoKind = "income" | "expense" | "shift" | "trip" | "ue" | "vehicle";

const strip = (d: any) => {
  const { id, _id, profile_id, created_at, updated_at, state, ...rest } = d || {};
  return rest;
};

/** Fetch the full records before deleting them so a deletion can be undone. */
export async function snapshot(kind: UndoKind, ids: string[]): Promise<any[]> {
  try {
    const want = new Set(ids);
    let list: any[] = [];
    if (kind === "income") list = await api.listIncome();
    else if (kind === "expense") list = await api.listExpenses();
    else if (kind === "shift") list = await api.listShifts();
    else if (kind === "trip") list = await api.listTrips();
    else if (kind === "ue") list = await api.ueJobs();
    else list = await api.listVehicles();
    return list.filter((d) => want.has(d.id)).map(strip);
  } catch { return []; }
}

/** Re-create records captured by snapshot(). */
export async function restore(kind: UndoKind, docs: any[]): Promise<void> {
  if (!docs.length) return;
  if (kind === "ue") { await api.ueAddJobs(docs); return; }
  for (const d of docs) {
    if (kind === "income") await api.addIncome(d);
    else if (kind === "expense") await api.addExpense(d);
    else if (kind === "shift") await api.addShift(d);
    else if (kind === "trip") await api.addTrip(d);
    else await api.addVehicle(d);
  }
}
