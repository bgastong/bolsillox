import { Router } from "express";
import { inject } from "light-my-request";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { toISODate } from "./recurring.js";
import { MCP_TOOLS } from "./mcpTools.js";

/*
Marca de un pedido interno del MCP: el usuario del token. Es una propiedad del
objeto del pedido (no un header), asi que no se puede mandar desde afuera; la
lee el middleware de sesion de app.js.
*/
export const MCP_USER = Symbol("mcpUser");

const RESPONSE_METHODS = ["setTimeout", "writeHead", "write", "end", "destroy", "addTrailers"];

const text = (data, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
  ...(isError && { isError: true }),
});

function toQuery(args) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

/*
Servidor MCP de bolsillox (/mcp): lo usan Claude y otros asistentes con el
permiso de la persona (OAuth, ver oauth.js). Cada pedido arma un servidor nuevo,
sin estado (en Vercel cada pedido puede caer en otra instancia).
Las herramientas (mcpTools.js) son rutas de la API: se ejecutan por dentro, en
esta misma app, con el usuario del token.
- dispatch: la app de Express (para los pedidos internos).
- origin(req): URL publica de la app (https://bolsillox.com.ar).
*/
export function mcpRouter({ oauth, dispatch, origin, now, tools = MCP_TOOLS }) {
  const router = Router();

  async function callApi(userId, { method = "GET", path }, args) {
    const response = await inject(
      (req, res) => {
        req[MCP_USER] = userId;
        // Express le cambia el prototipo a la respuesta: sin esto se pierden los
        // metodos de light-my-request que juntan el cuerpo.
        for (const name of RESPONSE_METHODS) res[name] = Object.getPrototypeOf(res)[name];
        dispatch(req, res);
      },
      method === "GET"
        ? { method, url: `${path}${toQuery(args)}` }
        : { method, url: path, payload: args, headers: { "content-type": "application/json" } },
    );
    const body = response.body ? JSON.parse(response.body) : null;
    return { ok: response.statusCode < 400, body };
  }

  function buildServer(userId) {
    const server = new McpServer(
      { name: "bolsillox", version: "1.1.0" },
      {
        instructions:
          "Finanzas personales de la persona en bolsillox (Argentina). Montos en pesos (ARS) salvo que se indique USD. " +
          "Las categorias llegan como clave (food, custom_3...): su nombre esta en listar_categorias.",
      },
    );

    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input ?? {},
          annotations: tool.write
            ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
            : { readOnlyHint: true, openWorldHint: false },
        },
        async (args = {}) => {
          const params = tool.prepare ? tool.prepare(args, { today: toISODate(now()) }) : args;
          const { ok, body } = await callApi(userId, tool, params);
          if (!ok) return text(body, true);
          return text(tool.result ? tool.result(body) : body);
        },
      );
    }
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
    const server = buildServer(req.auth.extra.userId);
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
