import { Router } from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import {
  CATEGORIES_BY_TYPE,
  CURRENCIES,
  MOVEMENT_TYPES,
  PAYMENT_METHODS,
  TITLE_MAX_LENGTH,
  NOTE_MAX_LENGTH,
} from "../shared/catalog.js";
import { isValidISODate, movementSchema } from "../shared/movementSchema.js";
import { translations } from "../src/i18n/translations.js";
import { buildSummary, currentMonthKey, monthRange } from "./summary.js";
import { toISODate } from "./recurring.js";

const labels = translations.es;
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Formato AAAA-MM");
const dateSchema = z.string().refine(isValidISODate, "Fecha AAAA-MM-DD");

const CHART_FIELDS = new Set(["daily", "monthly", "recent", "hasMovements", "latestMonth"]);

const json = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });

/*
Servidor MCP de bolsillox (/mcp): lo usan Claude y otros asistentes con el
permiso de la persona (OAuth, ver oauth.js). Cada pedido arma un servidor
nuevo, sin estado (en Vercel cada pedido puede caer en otra instancia).
Las herramientas solo leen o agregan movimientos: no editan ni borran nada.
- services: { repo, categories, budgets, rates, recurring, receivables }
- prepareUser(userId): lo mismo que corre antes de cada pedido de la API (cuotas del dia).
- origin(req): URL publica de la app (https://bolsillox.com.ar).
*/
export function mcpRouter({ oauth, services, prepareUser, origin, now }) {
  const { repo, categories, budgets, rates, recurring, receivables } = services;
  const router = Router();

  // Nombre de cada categoria (las propias son "custom_<id>").
  async function categoryNames(userId) {
    const names = new Map();
    for (const [type, keys] of Object.entries(CATEGORIES_BY_TYPE)) {
      for (const key of keys) names.set(key, { key, type, name: labels[`cat_${key}`] ?? key });
    }
    for (const custom of await categories.list(userId)) {
      names.set(custom.key, { key: custom.key, type: custom.type, name: custom.name });
    }
    return names;
  }

  async function withNames(userId, rows) {
    const names = await categoryNames(userId);
    return rows.map((row) => ({ ...row, category: names.get(row.category)?.name ?? row.category }));
  }

  function buildServer(userId) {
    const server = new McpServer(
      { name: "bolsillox", version: "1.0.0" },
      {
        instructions:
          "Finanzas personales de la persona en bolsillox (Argentina). Montos en pesos (ARS) salvo que se indique USD. " +
          "Para cargar un movimiento usa la clave de categoria de listar_categorias.",
      },
    );
    const readOnly = { readOnlyHint: true, openWorldHint: false };

    server.registerTool(
      "resumen_mes",
      {
        title: "Resumen del mes",
        description:
          "Saldo total, ingresos, gastos, ahorro y gasto por categoria de un mes (por defecto el actual), comparado con el mes anterior.",
        inputSchema: {
          mes: monthSchema.optional().describe("Mes AAAA-MM. Por defecto, el actual."),
          moneda: z.enum(CURRENCIES).optional().describe("Moneda en la que se muestran los totales. Por defecto ARS."),
        },
        annotations: readOnly,
      },
      async ({ mes, moneda = "ARS" }) => {
        const rate = await rates.getActiveRate(userId);
        const today = toISODate(now());
        const month = mes ?? currentMonthKey(now());
        const full = await buildSummary(repo, userId, month, { target: moneda, rate, today });
        // Sin las series para graficos: solo los totales.
        const summary = Object.fromEntries(Object.entries(full).filter(([key]) => !CHART_FIELDS.has(key)));
        return json({ ...summary, byCategory: await withNames(userId, summary.byCategory) });
      },
    );

    server.registerTool(
      "listar_movimientos",
      {
        title: "Listar movimientos",
        description: "Busca ingresos y gastos, del mas reciente al mas viejo, con filtros opcionales.",
        inputSchema: {
          desde: dateSchema.optional().describe("Fecha inicial AAAA-MM-DD (incluida)."),
          hasta: dateSchema.optional().describe("Fecha final AAAA-MM-DD (incluida)."),
          tipo: z.enum(MOVEMENT_TYPES).optional().describe("income = ingreso, expense = gasto."),
          categoria: z.string().optional().describe("Clave de categoria (ver listar_categorias)."),
          texto: z.string().trim().max(80).optional().describe("Texto a buscar en el titulo o la nota."),
          limite: z.number().int().min(1).max(200).optional().describe("Cantidad maxima. Por defecto 50."),
        },
        annotations: readOnly,
      },
      async ({ desde, hasta, tipo, categoria, texto, limite = 50 }) => {
        const rows = await repo.list(userId, {
          from: desde,
          to: hasta,
          type: tipo,
          category: categoria,
          q: texto || undefined,
          sort: "date",
          order: "desc",
          limit: limite,
        });
        const movements = rows.map(({ id, type, title, amount, currency, date, category, paymentMethod, note }) => ({
          id,
          type,
          title,
          amount,
          currency,
          date,
          category,
          paymentMethod,
          ...(note && { note }),
        }));
        return json(await withNames(userId, movements));
      },
    );

    server.registerTool(
      "agregar_movimiento",
      {
        title: "Agregar movimiento",
        description:
          "Carga un gasto o un ingreso. Confirmá con la persona el monto y la categoria antes de cargarlo si hay dudas.",
        inputSchema: {
          tipo: z.enum(MOVEMENT_TYPES).describe("income = ingreso, expense = gasto."),
          titulo: z.string().trim().min(1).max(TITLE_MAX_LENGTH).describe("Descripcion corta, por ejemplo 'Supermercado'."),
          monto: z.number().positive().describe("Monto positivo, sin signo."),
          categoria: z.string().describe("Clave de categoria del mismo tipo (ver listar_categorias)."),
          medio_pago: z.enum(PAYMENT_METHODS).optional().describe("Medio de pago. Por defecto debit."),
          moneda: z.enum(CURRENCIES).optional().describe("Por defecto ARS."),
          fecha: dateSchema.optional().describe("AAAA-MM-DD. Por defecto, hoy."),
          nota: z.string().trim().max(NOTE_MAX_LENGTH).optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async ({ tipo, titulo, monto, categoria, medio_pago = "debit", moneda = "ARS", fecha, nota = "" }) => {
        const data = movementSchema.parse({
          type: tipo,
          title: titulo,
          amount: monto,
          category: categoria,
          paymentMethod: medio_pago,
          currency: moneda,
          date: fecha ?? toISODate(now()),
          note: nota,
        });
        await categories.assertUsable(userId, data.type, data.category);
        const movement = await repo.create(userId, data);
        const [named] = await withNames(userId, [movement]);
        return json({ created: named });
      },
    );

    server.registerTool(
      "listar_categorias",
      {
        title: "Listar categorias",
        description: "Categorias de gastos e ingresos (las fijas y las que creo la persona), con su clave.",
        inputSchema: {},
        annotations: readOnly,
      },
      async () => json([...(await categoryNames(userId)).values()]),
    );

    server.registerTool(
      "presupuestos",
      {
        title: "Presupuestos",
        description: "Limite mensual de cada categoria, cuanto se gasto y cuanto queda (por defecto el mes actual).",
        inputSchema: { mes: monthSchema.optional().describe("Mes AAAA-MM. Por defecto, el actual.") },
        annotations: readOnly,
      },
      async ({ mes }) => {
        const month = mes ?? currentMonthKey(now());
        const { from, to } = monthRange(month);
        const rate = await rates.getActiveRate(userId);
        const result = await budgets.list(userId, { from, to, rate });
        return json({ month, ...result, items: await withNames(userId, result.items) });
      },
    );

    server.registerTool(
      "proximos_pagos",
      {
        title: "Proximos pagos y cobros",
        description:
          "Cuotas y pagos recurrentes por vencer o vencidos sin pagar, y plata que le deben a la persona con fecha cercana.",
        inputSchema: {},
        annotations: readOnly,
      },
      async () => {
        const [payments, receivablesDue] = await Promise.all([
          recurring.alerts(userId),
          receivables.alerts(userId),
        ]);
        return json({ payments: await withNames(userId, payments), receivables: receivablesDue });
      },
    );

    return server;
  }

  // Sin token valido: 401 con la direccion de los datos de OAuth (asi la app sabe donde pedir permiso).
  async function bearer(req, res, next) {
    const [type, token] = (req.get("authorization") ?? "").split(" ");
    try {
      if (type?.toLowerCase() !== "bearer" || !token) throw new InvalidTokenError("Missing bearer token");
      req.auth = await oauth.provider.verifyAccessToken(token);
    } catch (error) {
      if (!(error instanceof InvalidTokenError)) throw error;
      const metadata = `${origin(req)}/.well-known/oauth-protected-resource/mcp`;
      res.set("WWW-Authenticate", `Bearer error="invalid_token", error_description="${error.message}", resource_metadata="${metadata}"`);
      res.status(401).json(error.toResponseObject());
      return;
    }
    next();
  }

  router.post("/mcp", bearer, async (req, res) => {
    const { userId } = req.auth.extra;
    await prepareUser(userId);
    const server = buildServer(userId);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  // Sin sesiones ni notificaciones del servidor: solo POST.
  router.all("/mcp", (req, res) => {
    res.set("Allow", "POST").status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed" },
      id: null,
    });
  });

  return router;
}
