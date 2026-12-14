import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { NOW, sessionCookie, startTestServer } from "./testHelpers.js";

/*
Conector MCP: una app (como Claude) se registra, la persona acepta en
/conectar/<id>, la app cambia el codigo por tokens y usa las herramientas.
*/
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const MINUTE = 60 * 1000;

function pkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

describe("conector MCP", () => {
  let api;
  let root;
  let clock = NOW.getTime();
  before(async () => {
    api = await startTestServer({ now: () => new Date(clock) });
    root = api.baseUrl.replace(/\/api$/, "");
  });
  after(() => api.stop());

  const form = (path, fields) =>
    fetch(`${root}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });

  async function register(body = {}) {
    const res = await fetch(`${root}/api/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Claude",
        redirect_uris: [CALLBACK],
        token_endpoint_auth_method: "none",
        ...body,
      }),
    });
    return { res, client: await res.json() };
  }

  async function authorize(client, { challenge, resource = `${root}/mcp`, state = "abc" } = {}) {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: CALLBACK,
      code_challenge: challenge ?? pkce().challenge,
      code_challenge_method: "S256",
      state,
      ...(resource && { resource }),
    });
    return fetch(`${root}/api/oauth/authorize?${params}`, { redirect: "manual" });
  }

  // Todo el flujo hasta los tokens.
  async function connect(cookie) {
    const { client } = await register();
    const { verifier, challenge } = pkce();
    const location = (await authorize(client, { challenge })).headers.get("location");
    const id = location.split("/").pop();
    const decision = await api.request(`/oauth/requests/${id}`, { method: "POST", cookie, body: { approve: true } });
    const code = new URL((await decision.json()).redirectTo).searchParams.get("code");
    const res = await form("/api/oauth/token", {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: client.client_id,
      redirect_uri: CALLBACK,
    });
    assert.equal(res.status, 200);
    return { client, tokens: await res.json() };
  }

  let rpcId = 0;
  async function rpc(token, method, params = {}) {
    const res = await fetch(`${root}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    return { res, body: res.headers.get("content-type")?.includes("json") ? await res.json() : null };
  }

  async function callTool(token, name, args = {}) {
    const { body } = await rpc(token, "tools/call", { name, arguments: args });
    const result = body.result;
    return { result, data: result.isError ? null : JSON.parse(result.content[0].text) };
  }

  test("publica donde pedir permiso", async () => {
    const resource = await (await fetch(`${root}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(resource.resource, `${root}/mcp`);
    assert.deepEqual(resource.authorization_servers, [root]);
    const server = await (await fetch(`${root}/.well-known/oauth-authorization-server`)).json();
    assert.equal(server.issuer, root);
    assert.equal(server.token_endpoint, `${root}/api/oauth/token`);
    assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
  });

  test("sin token responde 401 con la direccion de los datos de OAuth", async () => {
    const { res } = await rpc(null, "tools/list");
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate"), /resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp"/);
    assert.equal((await rpc("bxa_inventado", "tools/list")).res.status, 401);
  });

  test("no registra apps que vuelven a una direccion insegura", async () => {
    for (const uri of ["http://evil.com/callback", "javascript:alert(1)"]) {
      const { res } = await register({ redirect_uris: [uri] });
      assert.equal(res.status, 400, uri);
    }
    const { res } = await register({ redirect_uris: ["http://localhost:6274/callback"] });
    assert.equal(res.status, 201);
  });

  test("la persona ve que app pide permiso y la acepta", async () => {
    const { cookie } = await api.signup({ seed: true });
    const { client } = await register();
    const res = await authorize(client);
    assert.equal(res.status, 302);
    const id = res.headers.get("location").match(/^\/conectar\/([\w-]+)$/)[1];

    assert.equal((await api.request(`/oauth/requests/${id}`)).status, 401);
    const info = await (await api.request(`/oauth/requests/${id}`, { cookie })).json();
    assert.deepEqual(info, { client: { name: "Claude", redirectHost: "claude.ai" } });

    const decision = await api.request(`/oauth/requests/${id}`, { method: "POST", cookie, body: { approve: true } });
    const redirect = new URL((await decision.json()).redirectTo);
    assert.equal(redirect.origin + redirect.pathname, CALLBACK);
    assert.equal(redirect.searchParams.get("state"), "abc");
    assert.match(redirect.searchParams.get("code"), /^bxc_/);
    // Ya se uso: no se puede aceptar de nuevo.
    assert.equal((await api.request(`/oauth/requests/${id}`, { cookie })).status, 404);
  });

  test("si la rechaza, la app recibe access_denied", async () => {
    const { cookie } = await api.signup();
    const { client } = await register();
    const id = (await authorize(client)).headers.get("location").split("/").pop();
    const decision = await api.request(`/oauth/requests/${id}`, { method: "POST", cookie, body: { approve: false } });
    const redirect = new URL((await decision.json()).redirectTo);
    assert.equal(redirect.searchParams.get("error"), "access_denied");
    assert.equal(redirect.searchParams.get("code"), null);
  });

  test("el pedido vence a los 10 minutos", async () => {
    const { cookie } = await api.signup();
    const { client } = await register();
    const id = (await authorize(client)).headers.get("location").split("/").pop();
    clock += 11 * MINUTE;
    try {
      assert.equal((await api.request(`/oauth/requests/${id}`, { cookie })).status, 404);
    } finally {
      clock = NOW.getTime();
    }
  });

  test("rechaza tokens para otro servidor", async () => {
    const { client } = await register();
    const res = await authorize(client, { resource: "https://otro.com/mcp" });
    assert.equal(new URL(res.headers.get("location")).searchParams.get("error"), "invalid_target");
  });

  test("el codigo pide PKCE y sirve una sola vez", async () => {
    const { cookie } = await api.signup();
    const { client } = await register();
    const { verifier, challenge } = pkce();
    const id = (await authorize(client, { challenge })).headers.get("location").split("/").pop();
    const decision = await api.request(`/oauth/requests/${id}`, { method: "POST", cookie, body: { approve: true } });
    const code = new URL((await decision.json()).redirectTo).searchParams.get("code");
    const exchange = (codeVerifier) =>
      form("/api/oauth/token", {
        grant_type: "authorization_code",
        code,
        code_verifier: codeVerifier,
        client_id: client.client_id,
        redirect_uri: CALLBACK,
      });

    assert.equal((await exchange(pkce().verifier)).status, 400);
    const ok = await exchange(verifier);
    assert.equal(ok.status, 200);
    const tokens = await ok.json();
    assert.match(tokens.access_token, /^bxa_/);
    assert.equal(tokens.expires_in, 3600);
    const again = await exchange(verifier);
    assert.equal(again.status, 400);
    assert.equal((await again.json()).error, "invalid_grant");
  });

  test("las herramientas usan los datos de quien dio permiso", async () => {
    const { cookie } = await api.signup({ seed: true });
    const { tokens } = await connect(cookie);
    const token = tokens.access_token;

    const { res, body } = await rpc(token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    assert.equal(res.status, 200);
    assert.equal(body.result.serverInfo.name, "bolsillox");

    const tools = (await rpc(token, "tools/list")).body.result.tools.map((tool) => tool.name);
    assert.deepEqual(tools.sort(), [
      "agregar_movimiento",
      "cotizacion_dolar",
      "inversiones",
      "listar_categorias",
      "listar_cuotas",
      "listar_movimientos",
      "me_deben",
      "metas_de_ahorro",
      "presupuestos",
      "proximos_pagos",
      "resumen_mes",
    ]);

    const { data: added } = await callTool(token, "agregar_movimiento", {
      type: "expense",
      title: "Café con medialunas",
      amount: 4500,
      category: "food",
    });
    assert.equal(added.title, "Café con medialunas");
    assert.equal(added.category, "food");
    assert.equal(added.date, "2026-10-15");
    assert.equal(added.paymentMethod, "debit");

    const { data: found } = await callTool(token, "listar_movimientos", { q: "medialunas" });
    assert.equal(found.length, 1);
    assert.equal(found[0].amount, 4500);

    // En la app se ve igual.
    const fromApp = await (await api.request("/movements?q=medialunas", { cookie })).json();
    assert.equal(fromApp.length, 1);

    const { data: summary } = await callTool(token, "resumen_mes");
    assert.equal(summary.month, "2026-10");
    assert.ok(summary.expense >= 4500);
    assert.ok(summary.byCategory.some((item) => item.category === "food"));
    assert.equal(summary.daily, undefined);

    // Lo mismo que devuelve la API a la app.
    const fromAppSummary = await (await api.request("/summary", { cookie })).json();
    assert.equal(summary.balance, fromAppSummary.balance);

    const { data: categories } = await callTool(token, "listar_categorias");
    assert.ok(categories.some((item) => item.key === "salary" && item.type === "income" && item.name === "Sueldo"));

    const { data: budgets } = await callTool(token, "presupuestos");
    assert.equal(budgets.month, "2026-10");
    assert.ok(Array.isArray(budgets.items));

    // Los datos de ejemplo traen cuotas y recurrentes.
    const { data: rules } = await callTool(token, "listar_cuotas");
    assert.ok(rules.length > 0);
    assert.deepEqual(rules, await (await api.request("/recurring", { cookie })).json());

    for (const name of ["proximos_pagos", "me_deben", "metas_de_ahorro", "inversiones"]) {
      const { result, data } = await callTool(token, name);
      assert.notEqual(result.isError, true, name);
      assert.ok(Array.isArray(data), name);
    }
    const { data: rates } = await callTool(token, "cotizacion_dolar");
    assert.ok(rates, "cotizacion_dolar");
  });

  test("un dato invalido vuelve como error de la herramienta", async () => {
    const { cookie } = await api.signup();
    const { tokens } = await connect(cookie);
    const { result } = await callTool(tokens.access_token, "agregar_movimiento", {
      type: "expense",
      title: "Sueldo",
      amount: 100,
      category: "salary",
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /validation_error/);
    const movements = await (await api.request("/movements", { cookie })).json();
    assert.equal(movements.length, 0);
  });

  test("el token se renueva y el anterior deja de servir", async () => {
    const { cookie } = await api.signup();
    const { client, tokens } = await connect(cookie);
    const refresh = (token) =>
      form("/api/oauth/token", { grant_type: "refresh_token", refresh_token: token, client_id: client.client_id });

    const res = await refresh(tokens.refresh_token);
    assert.equal(res.status, 200);
    const renewed = await res.json();
    assert.notEqual(renewed.access_token, tokens.access_token);
    assert.equal((await refresh(tokens.refresh_token)).status, 400);
    assert.equal((await rpc(tokens.access_token, "tools/list")).res.status, 401);
    assert.equal((await rpc(renewed.access_token, "tools/list")).res.status, 200);
  });

  test("el token de acceso vence a la hora", async () => {
    const { cookie } = await api.signup();
    const { tokens } = await connect(cookie);
    clock += 61 * MINUTE;
    try {
      assert.equal((await rpc(tokens.access_token, "tools/list")).res.status, 401);
    } finally {
      clock = NOW.getTime();
    }
  });

  test("se ve en Configuracion y se puede desconectar", async () => {
    const { cookie } = await api.signup();
    const { tokens } = await connect(cookie);
    const connections = await (await api.request("/oauth/connections", { cookie })).json();
    assert.equal(connections.length, 1);
    assert.equal(connections[0].name, "Claude");

    const other = await api.signup();
    const foreign = await api.request(`/oauth/connections/${connections[0].id}`, {
      method: "DELETE",
      cookie: other.cookie,
    });
    assert.equal(foreign.status, 404);

    const res = await api.request(`/oauth/connections/${connections[0].id}`, { method: "DELETE", cookie });
    assert.equal(res.status, 204);
    assert.equal((await rpc(tokens.access_token, "tools/list")).res.status, 401);
    assert.deepEqual(await (await api.request("/oauth/connections", { cookie })).json(), []);
  });

  test("una cuenta de prueba no puede conectar apps", async () => {
    const demo = await api.request("/auth/demo", { method: "POST", body: { language: "es" } });
    const cookie = sessionCookie(demo);
    const { client } = await register();
    const id = (await authorize(client)).headers.get("location").split("/").pop();
    const res = await api.request(`/oauth/requests/${id}`, { method: "POST", cookie, body: { approve: true } });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, "demo_account");
  });

  test("GET /mcp no esta permitido", async () => {
    const res = await fetch(`${root}/mcp`);
    assert.equal(res.status, 405);
  });
});
