import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sessionCookie, startTestServer } from "./testHelpers.js";

/*
"Dejar de recibir estos avisos": cada email de recordatorio trae un enlace a
/baja y los encabezados List-Unsubscribe (Gmail da de baja con un toque).
*/
const APP_URL = "https://bolsillox.com.ar";
let clock = new Date(2026, 9, 16, 12);
const outbox = [];
const mailer = {
  enabled: true,
  async send(message) {
    outbox.push(message);
  },
};

describe("baja de los avisos por email", () => {
  let api;
  let cookie;
  let firstToken;
  const cron = () => api.request("/cron/reminders", { headers: { Authorization: "Bearer clave" } });

  before(async () => {
    api = await startTestServer({ now: () => clock, mailer, cronSecret: "clave", publicUrl: APP_URL });
    const email = "baja@test.com";
    await api.request("/auth/register", {
      method: "POST",
      body: { name: "Gastón", email, password: "contraseña-segura", acceptTerms: true },
    });
    const code = outbox.at(-1).text.match(/\b\d{6}\b/)[0];
    cookie = sessionCookie(await api.request("/auth/verify-email", { method: "POST", body: { email, code } }));
    // Una cuota que vence el 18: avisa el 16 (2 dias antes) y el 17.
    await api.request("/recurring", {
      method: "POST",
      cookie,
      body: {
        type: "expense", title: "Notebook", amount: 100000, currency: "ARS", category: "shopping",
        paymentMethod: "credit", note: "", kind: "installments", installmentFirst: 1, installmentsTotal: 3,
        startDate: "2026-10-18",
      },
    });
    outbox.length = 0;
  });
  after(() => api.stop());

  test("el email trae el enlace y los encabezados para darse de baja", async () => {
    await cron();
    const [message] = outbox;
    const link = message.text.match(/https:\/\/bolsillox\.com\.ar\/baja\?t=([\w-]+)/);
    assert.ok(link, "enlace en el texto");
    firstToken = link[1];
    assert.ok(message.html.includes(`${APP_URL}/baja?t=${link[1]}`), "enlace en el HTML");
    assert.equal(message.headers["List-Unsubscribe"], `<${APP_URL}/api/unsubscribe?t=${link[1]}>`);
    assert.equal(message.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  });

  test("una clave inventada no da de baja a nadie", async () => {
    const res = await api.request("/unsubscribe?t=inventada", { method: "POST" });
    assert.equal(res.status, 404);
    const settings = await (await api.request("/notifications", { cookie })).json();
    assert.equal(settings.installmentEmails, true);
  });

  test("con un toque (como Gmail) apaga los avisos y no llegan mas", async () => {
    const token = outbox[0].headers["List-Unsubscribe"].match(/t=([\w-]+)/)[1];
    // Gmail manda el formulario desde sus servidores, con otro Origin.
    const res = await fetch(`${api.baseUrl}/unsubscribe?t=${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://mail.google.com" },
      body: "List-Unsubscribe=One-Click",
    });
    assert.equal(res.status, 200);
    const settings = await (await api.request("/notifications", { cookie })).json();
    assert.equal(settings.installmentEmails, false);
    assert.equal(settings.receivableEmails, false);

    outbox.length = 0;
    clock = new Date(2026, 9, 17, 12);
    await cron();
    assert.equal(outbox.length, 0);
  });

  test("la clave es siempre la misma: los emails viejos siguen sirviendo", async () => {
    await api.request("/notifications", { method: "PUT", cookie, body: { installmentEmails: true } });
    clock = new Date(2026, 9, 18, 12);
    await cron();
    assert.equal(outbox.length, 1);
    assert.ok(outbox[0].headers["List-Unsubscribe"].includes(`t=${firstToken}>`));
  });
});
