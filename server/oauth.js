import crypto from "node:crypto";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { HttpError } from "./errors.js";
import { sql } from "./sql.js";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// El pedido de autorizacion espera 10 minutos a que la persona acepte; el codigo dura 5.
const REQUEST_MS = 10 * MINUTE_MS;
const CODE_MS = 5 * MINUTE_MS;
// El token de acceso dura 1 hora; el de renovacion, 90 dias desde el ultimo uso.
export const ACCESS_TOKEN_SECONDS = 60 * 60;
const REFRESH_MS = 90 * DAY_MS;
// Las apps registradas que nunca se conectaron se borran a los 7 dias.
export const UNUSED_CLIENT_DAYS = 7;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const randomToken = (prefix) => `${prefix}${crypto.randomBytes(32).toString("base64url")}`;
const hashOf = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");

// Compara dos URLs de recurso sin la barra final ni el #.
function sameResource(a, b) {
  const clean = (value) => String(value).split("#")[0].replace(/\/$/, "");
  return clean(a) === clean(b);
}

// Solo vuelve a paginas HTTPS o a la propia compu (apps de escritorio, RFC 8252).
function safeRedirectUri(value) {
  try {
    const url = new URL(value);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function redirectWith(redirectUri, params) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.href;
}

/*
Servidor de autorizacion OAuth 2.1 del conector MCP (lo usan las rutas del SDK
de MCP, ver routes/oauth.js):
1. La app (por ejemplo Claude) se registra sola y manda a la persona a /api/oauth/authorize.
2. Se guarda el pedido y la persona ve /conectar/<id>: acepta o rechaza con su sesion.
3. Al aceptar se genera un codigo de un solo uso (con PKCE) que la app cambia por tokens.
4. Cada conexion tiene un token de acceso (1 hora) y uno para renovarlo (que cambia en cada uso).
- mcpUrl(req): URL publica del servidor MCP (el "resource" de los tokens).
*/
export function createOAuthService(db, { now = () => new Date(), mcpUrl }) {
  const later = (ms) => new Date(now().getTime() + ms);

  const clientsStore = {
    async getClient(clientId) {
      const row = await db.one(sql`SELECT info FROM oauth_clients WHERE id = ${String(clientId)}`);
      return row ? JSON.parse(row.info) : undefined;
    },

    // El SDK ya genero client_id (y client_secret si corresponde).
    async registerClient(client) {
      if (!client.redirect_uris?.length || !client.redirect_uris.every(safeRedirectUri)) {
        throw new InvalidClientMetadataError("redirect_uris must use https (or http on localhost)");
      }
      const info = { ...client, client_name: client.client_name?.slice(0, 80) };
      await db.run(sql`
        INSERT INTO oauth_clients (id, info, created_at)
        VALUES (${info.client_id}, ${JSON.stringify(info)}, ${now()})
      `);
      return info;
    },
  };

  // Paso 1: guarda el pedido y manda a la pantalla de permiso de la app web.
  async function authorize(client, params, res) {
    if (params.resource && !sameResource(params.resource, mcpUrl(res.req))) {
      throw new InvalidTargetError("Unknown resource");
    }
    const id = randomToken("");
    await db.run(sql`
      INSERT INTO oauth_requests
        (id_hash, client_id, redirect_uri, code_challenge, state, scopes, resource, expires_at)
      VALUES (${hashOf(id)}, ${client.client_id}, ${params.redirectUri}, ${params.codeChallenge},
              ${params.state ?? null}, ${(params.scopes ?? []).join(" ")}, ${params.resource?.href ?? null},
              ${later(REQUEST_MS)})
    `);
    res.redirect(302, `/conectar/${id}`);
  }

  async function pendingRequest(id) {
    const row = await db.one(sql`
      SELECT r.id_hash AS "idHash", r.redirect_uri AS "redirectUri", r.state, c.info
      FROM oauth_requests r JOIN oauth_clients c ON c.id = r.client_id
      WHERE r.id_hash = ${hashOf(id)} AND r.user_id IS NULL AND r.expires_at > ${now()}
    `);
    if (!row) throw new HttpError(404, "oauth_request_not_found");
    return row;
  }

  // Paso 2: lo que muestra la pantalla de permiso.
  async function describeRequest(id) {
    const row = await pendingRequest(id);
    const info = JSON.parse(row.info);
    return { client: { name: info.client_name || null, redirectHost: new URL(row.redirectUri).host } };
  }

  // Paso 2: la persona acepta (codigo) o rechaza. Devuelve a donde volver.
  async function decide(id, user, approve) {
    if (approve && user.demoExpiresAt) throw new HttpError(403, "demo_account");
    const row = await pendingRequest(id);
    if (!approve) {
      await db.run(sql`DELETE FROM oauth_requests WHERE id_hash = ${row.idHash}`);
      return { redirectTo: redirectWith(row.redirectUri, { error: "access_denied", state: row.state }) };
    }
    const code = randomToken("bxc_");
    const updated = await db.run(sql`
      UPDATE oauth_requests SET user_id = ${user.id}, code_hash = ${hashOf(code)}, expires_at = ${later(CODE_MS)}
      WHERE id_hash = ${row.idHash} AND user_id IS NULL
    `);
    if (!updated) throw new HttpError(404, "oauth_request_not_found");
    return { redirectTo: redirectWith(row.redirectUri, { code, state: row.state }) };
  }

  async function challengeForAuthorizationCode(client, code) {
    const row = await db.one(sql`
      SELECT code_challenge AS "codeChallenge" FROM oauth_requests
      WHERE code_hash = ${hashOf(code)} AND client_id = ${client.client_id} AND expires_at > ${now()}
    `);
    if (!row) throw new InvalidGrantError("Invalid authorization code");
    return row.codeChallenge;
  }

  async function issueTokens(grantId, scopes) {
    const accessToken = randomToken("bxa_");
    const refreshToken = randomToken("bxr_");
    const updated = await db.run(sql`
      UPDATE oauth_grants SET access_hash = ${hashOf(accessToken)},
        access_expires_at = ${later(ACCESS_TOKEN_SECONDS * 1000)},
        refresh_hash = ${hashOf(refreshToken)}, refresh_expires_at = ${later(REFRESH_MS)},
        last_used_at = ${now()}
      WHERE id = ${grantId}
    `);
    if (!updated) throw new InvalidGrantError("Invalid grant");
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      refresh_token: refreshToken,
      ...(scopes && { scope: scopes }),
    };
  }

  // Paso 3: el codigo se borra al usarlo (un solo uso, aunque lleguen dos pedidos juntos).
  async function exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
    const row = await db.one(sql`
      DELETE FROM oauth_requests
      WHERE code_hash = ${hashOf(code)} AND client_id = ${client.client_id}
      RETURNING user_id AS "userId", redirect_uri AS "redirectUri", scopes, resource, expires_at AS "expiresAt"
    `);
    if (!row || new Date(row.expiresAt) <= now()) throw new InvalidGrantError("Invalid authorization code");
    if (redirectUri && redirectUri !== row.redirectUri) throw new InvalidGrantError("redirect_uri mismatch");
    // Valores provisorios: issueTokens los reemplaza enseguida.
    const grant = await db.one(sql`
      INSERT INTO oauth_grants (user_id, client_id, scopes, resource, access_hash, access_expires_at,
                                refresh_hash, refresh_expires_at, created_at, last_used_at)
      VALUES (${row.userId}, ${client.client_id}, ${row.scopes}, ${row.resource}, ${randomToken("tmp_")},
              ${now()}, ${randomToken("tmp_")}, ${now()}, ${now()}, ${now()})
      RETURNING id
    `);
    return issueTokens(grant.id, row.scopes);
  }

  // Paso 4: el token de renovacion cambia en cada uso; el viejo deja de servir.
  async function exchangeRefreshToken(client, refreshToken) {
    const row = await db.one(sql`
      SELECT id, scopes FROM oauth_grants
      WHERE refresh_hash = ${hashOf(refreshToken)} AND client_id = ${client.client_id}
        AND refresh_expires_at > ${now()}
    `);
    if (!row) throw new InvalidGrantError("Invalid refresh token");
    return issueTokens(row.id, row.scopes);
  }

  // Cada pedido al MCP: de quien es el token (las cuentas de prueba vencidas no entran).
  async function verifyAccessToken(token) {
    const time = now();
    const row = await db.one(sql`
      UPDATE oauth_grants g SET last_used_at = ${time}
      FROM users u
      WHERE g.access_hash = ${hashOf(token)} AND g.access_expires_at > ${time}
        AND u.id = g.user_id AND (u.demo_expires_at IS NULL OR u.demo_expires_at > ${time})
      RETURNING g.user_id AS "userId", g.client_id AS "clientId", g.scopes, g.resource,
                g.access_expires_at AS "expiresAt"
    `);
    if (!row) throw new InvalidTokenError("Invalid or expired token");
    return {
      token,
      clientId: row.clientId,
      scopes: row.scopes ? row.scopes.split(" ") : [],
      expiresAt: Math.floor(new Date(row.expiresAt).getTime() / 1000),
      ...(row.resource && { resource: new URL(row.resource) }),
      extra: { userId: row.userId },
    };
  }

  async function revokeToken(client, { token }) {
    const hash = hashOf(token);
    await db.run(sql`
      DELETE FROM oauth_grants
      WHERE client_id = ${client.client_id} AND (access_hash = ${hash} OR refresh_hash = ${hash})
    `);
  }

  // Apps conectadas, para verlas y desconectarlas desde Configuracion.
  async function listConnections(userId) {
    const rows = await db.all(sql`
      SELECT g.id, c.info, g.created_at AS "createdAt", g.last_used_at AS "lastUsedAt"
      FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
      WHERE g.user_id = ${userId} AND g.refresh_expires_at > ${now()}
      ORDER BY g.created_at DESC
    `);
    return rows.map(({ info, ...row }) => ({ ...row, name: JSON.parse(info).client_name || null }));
  }

  async function removeConnection(userId, id) {
    return (await db.run(sql`DELETE FROM oauth_grants WHERE id = ${id} AND user_id = ${userId}`)) > 0;
  }

  // Limpieza (ver maintenance.js): pedidos y conexiones vencidos y apps que nunca se usaron.
  async function cleanup() {
    const time = now();
    const unusedBefore = new Date(time.getTime() - UNUSED_CLIENT_DAYS * DAY_MS);
    const requests = await db.run(sql`DELETE FROM oauth_requests WHERE expires_at < ${time}`);
    const grants = await db.run(sql`DELETE FROM oauth_grants WHERE refresh_expires_at < ${time}`);
    const clients = await db.run(sql`
      DELETE FROM oauth_clients c WHERE c.created_at < ${unusedBefore}
        AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM oauth_requests r WHERE r.client_id = c.id)
    `);
    return requests + grants + clients;
  }

  return {
    provider: {
      clientsStore,
      authorize,
      challengeForAuthorizationCode,
      exchangeAuthorizationCode,
      exchangeRefreshToken,
      verifyAccessToken,
      revokeToken,
    },
    describeRequest,
    decide,
    listConnections,
    removeConnection,
    cleanup,
  };
}
