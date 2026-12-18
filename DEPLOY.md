# Subir bolsillox a internet

La app queda en tu dominio (por ejemplo `https://bolsillox.com.ar`), cada persona crea su cuenta y sus datos se guardan en una base Postgres en la nube.

- **Vercel** publica la web y ejecuta la API. Siempre está activa: no se "duerme".
- **Neon** guarda la base de datos Postgres.
- **Resend** manda los emails con códigos (opcional).

> **Plan gratis de Vercel (Hobby):** es para proyectos personales, sin fines comerciales. Si cobrás o ponés publicidad, corresponde el plan Pro.

Vercel publica lo que hay en la rama `master`: mergeá los PRs antes de empezar.

## 1. Base de datos en Neon

Si ya tenés una base de Neon con datos, **usá esa misma**: tus cuentas y movimientos siguen ahí. Solo necesitás la URL "pooled" (punto 3).

1. Entrá a [neon.tech](https://neon.tech) y creá una cuenta. Podés usar tu cuenta de GitHub.
2. Creá un proyecto:
   - **Name:** `bolsillox`
   - **Region:** AWS **US East (N. Virginia)**. Es la misma zona donde corre la API en Vercel (`iad1`).
3. En el panel del proyecto, tocá **Connect**, activá **Connection pooling** y copiá la **connection string**. Empieza con `postgresql://`, el host tiene `-pooler` y termina con `?sslmode=require`.

Es la contraseña de tu base: no la subas al repo ni la compartas. No hace falta crear tablas: la app las crea sola.

## 2. Proyecto en Vercel

1. Entrá a [vercel.com](https://vercel.com) y creá una cuenta con GitHub (plan **Hobby**).
2. Tocá **Add New… → Project** e importá el repositorio `bgastong/bolsillox`. Si no aparece, tocá **Adjust GitHub App Permissions** y dale acceso.
3. Vercel lee `vercel.json` y completa solo la configuración (Vite, `npm run build`, carpeta `dist`). No cambies nada.
4. Abrí **Environment Variables** y cargá:

   | Variable | Valor |
   | --- | --- |
   | `DATABASE_URL` | la connection string pooled de Neon |
   | `PG_POOL_MAX` | `2` |
   | `PUBLIC_URL` | `https://bolsillox.com.ar` (tu dominio, sin `/` al final) |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | si usás el login con Google (paso 5) |
   | `RESEND_API_KEY`, `EMAIL_FROM` | si usás los códigos por email (paso 6) |
   | `ALERT_EMAIL` | tu email, para recibir avisos de errores (paso 7) |
   | `CRON_SECRET` | una clave larga al azar, para los recordatorios de cuotas (paso 7) |

5. Tocá **Deploy**. Tarda uno o dos minutos. Al terminar te da una dirección de prueba, por ejemplo `https://bolsillox.vercel.app`.

Mientras no conectes el dominio, el login con Google solo anda si `PUBLIC_URL` es la dirección en la que estás. El login con email anda en cualquiera.

Cada vez que se mergea algo a `master`, Vercel publica la versión nueva. Cada PR también recibe su propia dirección de prueba.

Si cambiás una variable, tenés que volver a publicar: **Deployments → ⋯ → Redeploy**.

## 3. Conectar tu dominio

1. En Vercel, entrá al proyecto → **Settings → Domains** y agregá `bolsillox.com.ar`. Vercel te ofrece sumar también `www.bolsillox.com.ar` y redirigirlo; aceptá.
2. Vercel te muestra qué cargar. Tenés dos opciones:
   - **Registros DNS** (lo más simple si el dominio está en NIC.ar con otro DNS): un registro **A** para `@` y un **CNAME** para `www`, con los valores que muestra Vercel.
   - **Nameservers de Vercel**: en NIC.ar, en **Delegaciones**, poné los nameservers que te indica Vercel (`ns1.vercel-dns.com` y `ns2.vercel-dns.com`). Así todo el DNS se maneja desde Vercel, incluidos los registros de Resend.
3. Esperá a que el dominio aparezca como **Valid Configuration**. Puede tardar desde minutos hasta algunas horas (NIC.ar a veces tarda más). El certificado HTTPS se genera solo.

## 4. Crear tu cuenta

Abrí tu dominio, tocá **Crear cuenta** y listo.

## 5. Login con Google (opcional)

1. Entrá a [console.cloud.google.com](https://console.cloud.google.com) y creá un proyecto (por ejemplo, `bolsillox`).
2. Buscá **Google Auth Platform** (o **APIs y servicios → Pantalla de consentimiento de OAuth**) y configurala:
   - **Nombre de la app:** bolsillox
   - **Correo de asistencia:** tu email
   - **Público:** Externo
3. En **Público** (Audience), tocá **Publicar app**. Si la dejás en modo "Prueba", solo pueden entrar los emails que agregues como usuarios de prueba. bolsillox solo pide nombre y email, que son permisos básicos.
4. En **Clientes** (Clients), tocá **Crear cliente** (o abrí el que ya tenías):
   - **Tipo:** Aplicación web
   - **Orígenes de JavaScript autorizados:** `https://bolsillox.com.ar`
   - **URIs de redireccionamiento autorizados:**
     - `https://bolsillox.com.ar/api/auth/google/callback`
     - `http://localhost:5173/api/auth/google/callback` (para probar en tu compu)
5. Copiá el **ID de cliente** y el **Secreto del cliente** y cargalos en Vercel como `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. Después, **Redeploy**.

Para probarlo en tu compu, poné las mismas dos variables en tu `.env` y corré `npm run dev`.

## 6. Emails con código (verificación y recuperar contraseña)

Al crear una cuenta, bolsillox manda un código de 6 dígitos para confirmar el email. Lo mismo pasa con "¿Olvidaste tu contraseña?" y al cambiar el email. Los emails salen por **Resend** (el plan gratis alcanza: 3.000 emails por mes).

> Cargá `RESEND_API_KEY` recién cuando el dominio esté verificado en Resend. Con la clave cargada la app pide el código a todos, y sin dominio verificado Resend solo le manda emails a tu propia dirección: nadie más podría crear una cuenta.

1. Creá una cuenta en [resend.com](https://resend.com).
2. En **Domains**, tocá **Add Domain** y agregá `bolsillox.com.ar` (o un subdominio, como `mail.bolsillox.com.ar`).
3. Cargá los registros DNS que te muestra Resend (MX y TXT) donde manejes el DNS: en Vercel (**Settings → Domains**, o la sección **Domains** de tu cuenta) si pusiste sus nameservers, o en tu proveedor si no.
4. Cuando todos aparezcan como **Verified**, entrá a **API Keys** y creá una clave con permiso **Sending access**. Empieza con `re_`; copiala, se muestra una sola vez.
5. En Vercel cargá:
   - `RESEND_API_KEY`: la clave.
   - `EMAIL_FROM`: el remitente, por ejemplo `bolsillox <no-reply@bolsillox.com.ar>`.
6. **Redeploy** y probá crear una cuenta en una ventana de incógnito.

Sin `RESEND_API_KEY` la app sigue funcionando: las cuentas nuevas entran sin código y "¿Olvidaste tu contraseña?" no aparece. En tu compu, sin la clave, el código se muestra en la terminal de `npm run dev`.

Las cuentas creadas antes de activar esto no tienen que confirmar nada.

## 7. Avisos de errores, recordatorios de cuotas y estadísticas

**Avisos de errores por email.** Si algo falla en el servidor (un error 500) o en la página, te llega un email con el detalle técnico. Usa el mismo Resend de los códigos.

1. En Vercel, cargá `ALERT_EMAIL` con tu email y hacé **Redeploy**.
2. El mismo error se avisa como mucho una vez por hora, y como mucho llegan 20 emails por hora.
3. Los avisos no incluyen lo que cargan las personas: solo la ruta, el id de usuario y el error. Sin `ALERT_EMAIL`, los errores quedan solo en **Vercel → Logs**.

**Estadísticas de visitas (Vercel Web Analytics).** Cuenta visitas por página, país y dispositivo, sin cookies.

1. En Vercel, abrí el proyecto → **Analytics** → **Enable**.
2. Con el próximo deploy empiezan a aparecer los datos en esa misma pestaña.

**Recordatorios de cuotas por email.** Cuando una cuota vence en 2 días, mañana, hoy o se venció sin pagar, la persona recibe un email (lo puede apagar en Ajustes → Avisos). Usa el mismo Resend de los códigos.

1. En Vercel, cargá `CRON_SECRET` con una clave larga al azar (por ejemplo, la que da `openssl rand -hex 32`) y hacé **Redeploy**.
2. `vercel.json` ya trae un **Cron Job** que todos los días a las 11:00 UTC (8:00 en Argentina) llama a `/api/cron/reminders` con esa clave. Lo ves en **Settings → Cron Jobs**.
3. Sin `CRON_SECRET` los recordatorios igual salen, pero solo cuando alguien usa la app (la revisión corre como mucho una vez por hora).

**Limpieza automática.** Cada 6 horas la app borra sola las cuentas que no confirmaron el email en 7 días, y las sesiones, códigos y límites de intentos vencidos. No hay que configurar nada.

## 8. Términos y privacidad

Los textos están en `src/lib/legalContent.js`. Antes de publicar:

1. Completá tus datos en `OWNER`: nombre o razón social, CUIT/CUIL, domicilio, email de contacto y ciudad.
2. Hacelos revisar por un abogado.
3. Si después cambiás los textos, actualizá la fecha en `shared/legal.js`. Cada persona queda registrada con la versión que aceptó.

## 9. Conector para Claude (MCP)

No hay que configurar nada aparte de `PUBLIC_URL`. El servidor MCP queda en `PUBLIC_URL` + `/mcp`, con login OAuth (`/api/oauth/...` y `/.well-known/...`).

Para conectarlo: en Claude, Configuración → Conectores → Agregar conector personalizado, pegar `https://bolsillox.com.ar/mcp`, iniciar sesión en bolsillox y tocar Permitir. Cada persona ve y desconecta sus apps en Configuración → Conectar con Claude.

Las herramientas están en `server/mcpTools.js`: cada una es una ruta de la API que ya usa la app (resumen del mes, movimientos, categorías, presupuestos, cuotas, próximos pagos, lo que te deben, metas, inversiones y dólar). Pueden agregar movimientos, pero no editan ni borran nada. Para sumar una, se agrega una entrada a esa lista.

## Docker y Coolify (VPS propio)

Alternativa a Vercel + Neon: todo corre en tu servidor con `docker-compose.yml`, que levanta dos contenedores:

- **app**: la web, la API y el servidor MCP (`/mcp`) en el puerto 3001.
- **db**: Postgres 16, con los datos en el volumen `postgres-data`.

La app crea las tablas sola al arrancar.

### En Coolify

1. Instalá Coolify en el VPS (`curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash`) y entrá al panel en `http://IP-DEL-VPS:8000`.
2. **Projects → New → Resource** y elegí el repositorio `bgastong/bolsillox` (con la GitHub App de Coolify si es privado). Rama `master`.
3. **Build Pack:** Docker Compose. **Docker Compose Location:** `/docker-compose.yml`.
4. En el servicio **app**, en **Domains**, poné `https://bolsillox.com.ar:3001`. El `:3001` le dice a Coolify a qué puerto mandar el tráfico; la dirección pública queda sin puerto y con HTTPS (Let's Encrypt). Al servicio **db** no le pongas dominio.
5. En **Environment Variables** cargá, como mínimo:

   | Variable | Valor |
   | --- | --- |
   | `POSTGRES_PASSWORD` | una clave larga al azar (`openssl rand -hex 32`) |
   | `PUBLIC_URL` | `https://bolsillox.com.ar` (sin `/` al final) |

   El resto (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `ALERT_EMAIL`, `CRON_SECRET`, `PG_POOL_MAX`) es igual que en Vercel y está explicado en `.env.example`. `DATABASE_URL` no se carga: la arma el compose.
6. En el DNS del dominio, apuntá un registro **A** de `@` (y de `www` si lo usás) a la IP del VPS.
7. Tocá **Deploy**. Con **Auto Deploy** activado, cada merge a `master` vuelve a publicar.

**Recordatorios de cuotas.** En Vercel los dispara su cron; acá se hace con una tarea programada. Cargá `CRON_SECRET`, y en el recurso abrí **Scheduled Tasks → Add**:

- **Command:** `sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3001/api/cron/reminders'`
- **Frequency:** `0 11 * * *` (8:00 en Argentina)
- **Container name:** `app`

Sin la tarea, los recordatorios salen igual pero solo cuando alguien usa la app.

**Backups.** Los datos viven en el volumen `postgres-data` del VPS. Para sacar una copia:

```bash
docker compose exec db pg_dump -U bolsillox -Fc bolsillox > bolsillox.dump
```

En Coolify, buscá el nombre del contenedor de `db` con `docker ps` y usá `docker exec <contenedor> pg_dump ...`.

**Pasar los datos desde Neon.** Con la app parada (o antes del primer uso):

```bash
pg_dump -Fc "URL-DE-NEON" > neon.dump
docker exec -i <contenedor-db> pg_restore -U bolsillox -d bolsillox --clean --if-exists --no-owner < neon.dump
```

### Probar la imagen en tu compu

```bash
POSTGRES_PASSWORD=local PUBLIC_URL=http://localhost:3001 \
  docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

Abrí http://localhost:3001. `docker-compose.local.yml` publica el puerto y desactiva las cookies seguras (no hay HTTPS en local).

## VPS con Docker Compose y Caddy (sin Coolify)

Para un servidor chico (por ejemplo, una VM Ubuntu 24.04 de 1 GB de RAM con swap) se usa `docker-compose.prod.yml` encima de `docker-compose.yml`. Suma **Caddy**, que atiende los puertos 80 y 443, saca solo el certificado HTTPS y le pasa todo a la app. También limita la memoria: app 384 MB, Postgres 256 MB y Caddy 64 MB.

Antes de empezar:

- El firewall de la VM (en Azure, el grupo de seguridad de red) tiene que dejar entrar los puertos 22, 80 y 443.
- En el DNS del dominio, `@` y `www` tienen que ser registros **A** con la IP de la VM. Si el dominio usa los nameservers de Vercel, cargalos en Vercel → **Domains**; si no, donde esté el DNS (por ejemplo NIC.ar). Caddy necesita que el DNS ya apunte a la VM para sacar el certificado.

### 1. Entrar y preparar la VM (una sola vez)

```bash
ssh azureuser@IP-DE-LA-VM
```

Si Docker no está instalado:

```bash
curl -fsSL https://get.docker.com | sudo sh
```

Dejá que tu usuario use Docker sin `sudo`. Después salí con `exit` y volvé a entrar por SSH:

```bash
sudo usermod -aG docker $USER
```

Comprobá que anda con `docker compose version`.

### 2. Clonar el repo y crear el `.env` (una sola vez)

```bash
git clone https://github.com/bgastong/bolsillox.git
cd bolsillox
cat > .env <<EOF
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
DOMAIN=bolsillox.com.ar
PUBLIC_URL=https://bolsillox.com.ar
POSTGRES_PASSWORD=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 32)
EOF
chmod 600 .env
```

`COMPOSE_FILE` hace que `docker compose` use los dos archivos sin tener que nombrarlos cada vez.

Para sumar el login con Google, los emails o los avisos de errores, abrí el archivo con `nano .env` y agregá las variables que quieras de `.env.example` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `ALERT_EMAIL`). Guardá con Ctrl+O, Enter y Ctrl+X, y volvé a correr el paso 3.

### 3. Levantar

```bash
docker compose up -d --build
```

La primera vez tarda varios minutos, porque arma la imagen (con 1 GB de RAM usa el swap). Para ver cómo va:

```bash
docker compose ps
docker compose logs -f app caddy
```

Salís de los logs con Ctrl+C. Cuando `app` y `db` dicen `healthy` y Caddy muestra `certificate obtained successfully`, abrí `https://bolsillox.com.ar`.

### 4. Recordatorios de cuotas (una sola vez)

Abrí el cron con `crontab -e` (si pregunta el editor, elegí `nano`) y agregá esta línea al final. Corre todos los días a las 11:00 UTC (8:00 en Argentina):

```
0 11 * * * cd ~/bolsillox && docker compose exec -T app sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3001/api/cron/reminders' > /dev/null
```

### Actualizar a la última versión

Después de mergear a `master`:

```bash
cd ~/bolsillox
git pull
docker compose up -d --build
docker image prune -f
```

La base de datos y los certificados quedan en volúmenes de Docker: no se pierden al actualizar ni al reiniciar la VM, y los contenedores arrancan solos después de un reinicio.

### Backup y datos de Neon

Desde `~/bolsillox`:

```bash
# Copia de la base
docker compose exec -T db pg_dump -U bolsillox -Fc bolsillox > bolsillox-$(date +%F).dump

# Traer los datos de Neon (mejor antes de que alguien use la app nueva).
# pg_dump va en un contenedor de Postgres 17 por si Neon usa una versión más nueva.
docker run --rm postgres:17-alpine pg_dump --clean --if-exists --no-owner --no-acl "URL-DE-NEON" > neon.sql
docker compose exec -T db psql -U bolsillox -d bolsillox < neon.sql
docker compose restart app
```

Usá la URL de Neon **sin** `-pooler` en el host (la conexión directa).

Para bajar el backup a tu compu: `scp azureuser@IP-DE-LA-VM:~/bolsillox/bolsillox-*.dump .`

## Problemas comunes

| Qué pasa | Qué revisar |
| --- | --- |
| La API responde error 500 y en los logs dice `Falta la variable DATABASE_URL` | Cargala en **Settings → Environment Variables** y hacé **Redeploy**. |
| Error de base de datos o `too many connections` | Que `DATABASE_URL` sea la URL **pooled** de Neon (host con `-pooler`) y que `PG_POOL_MAX` sea `2`. |
| Cambié una variable y no se nota | Las variables se aplican en el próximo deploy: **Deployments → ⋯ → Redeploy**. |
| El dominio dice "Invalid Configuration" | Revisá los registros A/CNAME o los nameservers en NIC.ar. A veces tarda unas horas. |
| Google dice `redirect_uri_mismatch` | Que la URI cargada en Google sea exactamente `PUBLIC_URL` + `/api/auth/google/callback`. |
| Google vuelve al login con un error | Que `PUBLIC_URL` sea tu dominio y que la app de Google esté publicada (o tu email agregado como usuario de prueba). |
| No aparece el botón de Google | Que estén cargadas las dos variables `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. |
| No llegan los avisos de errores | Que `ALERT_EMAIL` y `RESEND_API_KEY` estén cargadas. Revisá spam. |
| No llegan los recordatorios de cuotas | Que `RESEND_API_KEY` y `CRON_SECRET` estén cargadas, que el Cron Job figure en **Settings → Cron Jobs** y que la persona no los haya apagado en Ajustes. Revisá spam. |
| No llegan los códigos por email | Que `RESEND_API_KEY` esté cargada y que el dominio de `EMAIL_FROM` esté verificado en Resend. En Vercel, **Logs** muestra el error de Resend; en Resend, **Emails** muestra cada envío. También fijate en spam. |
