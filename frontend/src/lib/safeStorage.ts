// localStorage.setItem throws when the quota is full, in some private modes
// and when site data is blocked. Persistence here is always best-effort: a
// failed write must never abort the in-memory change that triggered it (a
// pan tick, an overlay edit, closing an image). Every persistent write goes
// through trySetItem; it returns whether the value was stored.

export function trySetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
