import assert from "node:assert/strict";
import { test } from "node:test";
import { groupByPerson, personKey } from "./receivables.js";

test("misma persona aunque cambien espacios, mayusculas o tildes", () => {
  assert.equal(personKey("  Juan   Pérez "), "juan perez");
  assert.equal(personKey("JUAN PEREZ"), personKey("juan pérez"));
  assert.notEqual(personKey("Juan"), personKey("Juana"));
});

test("agrupa por persona y suma lo que falta cobrar por moneda", () => {
  const items = [
    { id: 1, person: "Ana", currency: "ARS", remaining: 1000.1 },
    { id: 2, person: "Leo", currency: "ARS", remaining: 500 },
    { id: 3, person: "ana ", currency: "ARS", remaining: 2000.2 },
    { id: 4, person: "Ana", currency: "USD", remaining: 50 },
  ];
  const groups = groupByPerson(items);
  assert.deepEqual(
    groups.map((group) => [group.person, group.items.map((item) => item.id)]),
    [
      ["Ana", [1, 3, 4]],
      ["Leo", [2]],
    ],
  );
  assert.deepEqual(groups[0].totals, [
    { currency: "ARS", amount: 3000.3 },
    { currency: "USD", amount: 50 },
  ]);
  assert.deepEqual(groups[1].totals, [{ currency: "ARS", amount: 500 }]);
});
