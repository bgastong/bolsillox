import { Router } from "express";
import { z } from "zod";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { HttpError } from "../errors.js";
import { createRateLimiter } from "../rateLimit.js";

const decisionSchema = z.object({ approve: z.boolean() });
const idSchema = z.coerce.number().int().positive();
const requestIdSchema = z.string().regex(/^[A-Za-z0-9_-]{20,100}$/);

function parseRequestId(raw) {
  const result = requestIdSchema.safeParse(raw);
  if (!result.success) throw new HttpError(404, "oauth_request_not_found");
  return result.data;
}

/*
Rutas publicas de OAuth para el conector MCP (van antes de la proteccion CSRF:
las llaman las apps, no esta pagina):
- /.well-known/...: donde esta cada cosa (RFC 9728 y RFC 8414).
- /api/oauth/register | authorize | token | revoke: los maneja el SDK de MCP.
Los limites de intentos son los de la base (rateLimit.js), no los en memoria del SDK.
*/
export function oauthPublicRouter(oauth, { db, now, origin, limits = {} }) {
  const router = Router();
  const limit = (name, max, windowMs) => {
    const limiter = createRateLimiter({ db, name, limit: max, windowMs, now });
    return async (req, res, next) => {
      await limiter.consume(req.ip);
      next();
    };
  };

  function protectedResource(req, res) {
    const base = origin(req);
    res.set("Access-Control-Allow-Origin", "*").json({
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      resource_name: "bolsillox",
      resource_documentation: base,
    });
  }

  router.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], protectedResource);

  router.get("/.well-known/oauth-authorization-server", (req, res) => {
    const base = origin(req);
    res.set("Access-Control-Allow-Origin", "*").json({
      issuer: base,
      authorization_endpoint: `${base}/api/oauth/authorize`,
      token_endpoint: `${base}/api/oauth/token`,
      registration_endpoint: `${base}/api/oauth/register`,
      revocation_endpoint: `${base}/api/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
      revocation_endpoint_auth_methods_supported: ["client_secret_post", "none"],
      service_documentation: base,
    });
  });

  const { provider } = oauth;
  router.use(
    "/api/oauth/register",
    limit("oauth_register", limits.register ?? 60, 60 * 60 * 1000),
    // Sin vencimiento del secreto: si venciera, la conexion se cortaria sola.
    clientRegistrationHandler({ clientsStore: provider.clientsStore, rateLimit: false, clientSecretExpirySeconds: 0 }),
  );
  router.use(
    "/api/oauth/authorize",
    limit("oauth_authorize", limits.authorize ?? 60, 15 * 60 * 1000),
    authorizationHandler({ provider, rateLimit: false }),
  );
  // Los codigos y tokens son largos y al azar: no se pueden adivinar. Sin limite
  // por IP porque los servidores de una app como Claude piden por todos sus usuarios.
  router.use("/api/oauth/token", tokenHandler({ provider, rateLimit: false }));
  router.use("/api/oauth/revoke", revocationHandler({ provider, rateLimit: false }));

  return router;
}

/*
Rutas con sesion: la pantalla de permiso (/conectar/<id>) y las apps
conectadas en Configuracion.
*/
export function oauthSessionRouter(oauth) {
  const router = Router();

  router.get("/requests/:id", async (req, res) => {
    res.json(await oauth.describeRequest(parseRequestId(req.params.id)));
  });

  router.post("/requests/:id", async (req, res) => {
    const { approve } = decisionSchema.parse(req.body ?? {});
    res.json(await oauth.decide(parseRequestId(req.params.id), req.user, approve));
  });

  router.get("/connections", async (req, res) => {
    res.json(await oauth.listConnections(req.user.id));
  });

  router.delete("/connections/:id", async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success || !(await oauth.removeConnection(req.user.id, id.data))) {
      throw new HttpError(404, "not_found");
    }
    res.status(204).end();
  });

  return router;
}
