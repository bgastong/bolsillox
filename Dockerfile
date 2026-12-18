# Imagen de produccion de bolsillox: un solo proceso de Node sirve la web
# (build de Vite), la API (/api) y el servidor MCP (/mcp) en el puerto 3001.

# 1) Build del frontend con todas las dependencias.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# 2) Imagen final: solo dependencias de produccion, el servidor y el build.
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=3001
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
# server/ importa algunos archivos de src/ (por ejemplo, las traducciones).
COPY server ./server
COPY shared ./shared
COPY src ./src
COPY --from=build /app/dist ./dist

USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/api/health > /dev/null || exit 1
CMD ["node", "server/index.js"]
