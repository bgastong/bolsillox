// Clave para juntar deudas de la misma persona: sin espacios de mas, sin
// mayusculas ni tildes ("  Juan  Perez" y "juan pérez" son la misma).
export function personKey(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/*
Agrupa las deudas por persona. Respeta el orden de la lista (cada grupo aparece
donde estaba su primera deuda) y suma lo que falta cobrar por moneda:
[{ key, person, items, totals: [{ currency, amount }] }].
*/
export function groupByPerson(items) {
  const groups = new Map();
  for (const item of items) {
    const key = personKey(item.person);
    let group = groups.get(key);
    if (!group) {
      group = { key, person: item.person.trim(), items: [], totals: new Map() };
      groups.set(key, group);
    }
    group.items.push(item);
    const currency = item.currency ?? "ARS";
    const sum = (group.totals.get(currency) ?? 0) + Number(item.remaining ?? 0);
    group.totals.set(currency, Math.round(sum * 100) / 100);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    totals: [...group.totals].map(([currency, amount]) => ({ currency, amount })),
  }));
}
