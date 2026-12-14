import { z } from "zod";
import {
  CATEGORIES_BY_TYPE,
  CURRENCIES,
  MOVEMENT_TYPES,
  NOTE_MAX_LENGTH,
  PAYMENT_METHODS,
  TITLE_MAX_LENGTH,
} from "../shared/catalog.js";
import { isValidISODate } from "../shared/movementSchema.js";
import { translations } from "../src/i18n/translations.js";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("Mes AAAA-MM. Por defecto, el actual.");
const date = z.string().refine(isValidISODate, "Fecha AAAA-MM-DD");
const currency = z.enum(CURRENCIES).describe("Moneda de los totales. Por defecto ARS.");

const CHART_FIELDS = new Set(["daily", "monthly", "recent", "hasMovements", "latestMonth", "hasDemoData"]);

// Sin mes, el actual (segun el reloj de la app).
const thisMonth = (args, { today }) => ({ month: today.slice(0, 7), ...args });

// Las categorias fijas no estan en la base: se suman con su nombre en español.
const builtInCategories = Object.entries(CATEGORIES_BY_TYPE).flatMap(([type, keys]) =>
  keys.map((key) => ({ key, type, name: translations.es[`cat_${key}`] ?? key })),
);

/*
Herramientas del conector MCP. Cada una es una ruta de la API que ya usa la
app: el MCP la ejecuta por dentro con el usuario del token (ver mcp.js), asi
devuelve exactamente lo mismo que se ve en pantalla.

Para sumar una: nombre, descripcion (la lee el asistente para elegirla), ruta y
los parametros que acepta. En un GET los parametros van como query; en un POST,
como cuerpo. Opcionales:
- prepare(args, { today }): completa o renombra parametros antes de llamar.
- result(data): recorta la respuesta (por ejemplo, las series de los graficos).
Solo hay rutas que leen o agregan: ninguna edita ni borra.
*/
export const MCP_TOOLS = [
  {
    name: "resumen_mes",
    title: "Resumen del mes",
    description:
      "Saldo total, ingresos, gastos, ahorro y gasto por categoria de un mes, comparado con el mes anterior.",
    path: "/api/summary",
    input: { month: month.optional(), currency: currency.optional() },
    prepare: thisMonth,
    // Sin las series para graficos: solo los totales.
    result: (summary) => Object.fromEntries(Object.entries(summary).filter(([key]) => !CHART_FIELDS.has(key))),
  },
  {
    name: "listar_movimientos",
    title: "Listar movimientos",
    description: "Busca ingresos y gastos, del mas reciente al mas viejo, con filtros opcionales.",
    path: "/api/movements",
    input: {
      from: date.optional().describe("Fecha inicial AAAA-MM-DD (incluida)."),
      to: date.optional().describe("Fecha final AAAA-MM-DD (incluida)."),
      type: z.enum(MOVEMENT_TYPES).optional().describe("income = ingreso, expense = gasto."),
      category: z.string().optional().describe("Clave de categoria (ver listar_categorias)."),
      q: z.string().trim().max(80).optional().describe("Texto a buscar en el titulo o la nota."),
      limit: z.number().int().min(1).max(200).optional().describe("Cantidad maxima. Por defecto 50."),
    },
    prepare: (args) => ({ limit: 50, ...args, sort: "date", order: "desc" }),
  },
  {
    name: "agregar_movimiento",
    title: "Agregar movimiento",
    description:
      "Carga un gasto o un ingreso. Si hay dudas con el monto o la categoria, confirmalo con la persona antes.",
    method: "POST",
    path: "/api/movements",
    input: {
      type: z.enum(MOVEMENT_TYPES).describe("income = ingreso, expense = gasto."),
      title: z.string().trim().min(1).max(TITLE_MAX_LENGTH).describe("Descripcion corta, por ejemplo 'Supermercado'."),
      amount: z.number().positive().describe("Monto positivo, sin signo."),
      category: z.string().describe("Clave de categoria del mismo tipo (ver listar_categorias)."),
      paymentMethod: z.enum(PAYMENT_METHODS).optional().describe("Medio de pago. Por defecto debit."),
      currency: z.enum(CURRENCIES).optional().describe("Por defecto ARS."),
      date: date.optional().describe("AAAA-MM-DD. Por defecto, hoy."),
      note: z.string().trim().max(NOTE_MAX_LENGTH).optional(),
    },
    prepare: (args, { today }) => ({ paymentMethod: "debit", date: today, ...args }),
    write: true,
  },
  {
    name: "listar_categorias",
    title: "Listar categorias",
    description: "Categorias de gastos e ingresos (las fijas y las que creo la persona), con la clave para filtrar o cargar.",
    path: "/api/categories",
    result: (custom) => [
      ...builtInCategories,
      ...custom.map(({ key, type, name }) => ({ key, type, name })),
    ],
  },
  {
    name: "presupuestos",
    title: "Presupuestos",
    description: "Limite mensual de cada categoria, cuanto se gasto y cuanto queda.",
    path: "/api/budgets",
    input: { month: month.optional() },
    prepare: thisMonth,
  },
  {
    name: "listar_cuotas",
    title: "Cuotas y pagos recurrentes",
    description:
      "Todas las compras en cuotas y los pagos o ingresos que se repiten cada mes: monto, cuotas pagadas y restantes, proximo vencimiento.",
    path: "/api/recurring",
  },
  {
    name: "proximos_pagos",
    title: "Proximos vencimientos",
    description: "Cuotas y pagos recurrentes por vencer en los proximos dias o vencidos sin pagar.",
    path: "/api/recurring/alerts",
  },
  {
    name: "me_deben",
    title: "Me deben",
    description: "Plata que le deben a la persona (prestamos, gastos compartidos): cuanto, quien, cuanto pagaron y vencimiento.",
    path: "/api/receivables",
  },
  {
    name: "metas_de_ahorro",
    title: "Metas de ahorro",
    description: "Metas de ahorro con lo juntado, lo que falta y cuanto separar por mes.",
    path: "/api/goals",
  },
  {
    name: "inversiones",
    title: "Inversiones",
    description: "Inversiones cargadas, con aportes, rescates y valor actual.",
    path: "/api/investments",
  },
  {
    name: "cotizacion_dolar",
    title: "Cotizacion del dolar",
    description: "Cotizacion del dolar (oficial, blue y MEP) y cual usa la persona para convertir.",
    path: "/api/rates",
  },
];
