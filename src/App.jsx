import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import Splash from "./components/Brand/Splash";
import { BrandMark } from "./components/Brand/BrandIcons";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/hooks/useLanguage";
import { whenIdle } from "@/lib/idle";

// Cada pantalla se carga bajo demanda. La app con sesion (AppShell) tambien:
// la pagina de inicio y el login no la descargan.
const AppShell = lazy(() => import("./AppShell"));
const loadAppShell = () => import("./AppShell");
const Login = lazy(() => import("./pages/Login"));
const Landing = lazy(() => import("./pages/Landing"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const Terms = lazy(() => import("./pages/Terms"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Register = lazy(() => import("./pages/Register"));
const Connect = lazy(() => import("./pages/Connect"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));

/*
Pantalla de permiso del conector (/conectar/<id>) sin sesion: se recuerda para
volver despues del login. El login con email vuelve solo (state.from); el de
Google pasa por otra pagina y termina en el inicio, por eso se guarda aca.
*/
const PENDING_CONNECT_KEY = "bolsillox.pendingConnect";

function rememberConnect(path) {
  try {
    sessionStorage.setItem(PENDING_CONNECT_KEY, path);
  } catch {
    // sin storage: despues del login con Google hay que volver a conectar desde la app
  }
}

function takePendingConnect() {
  try {
    const path = sessionStorage.getItem(PENDING_CONNECT_KEY);
    sessionStorage.removeItem(PENDING_CONNECT_KEY);
    return path?.startsWith("/conectar/") ? path : null;
  } catch {
    return null;
  }
}

// Despues de este tiempo se explica por que tarda (servidor gratis "dormido").
const SLOW_LOADING_MS = 4000;

// Mientras se averigua si hay sesion.
function FullScreenLoader() {
  const { t } = useLanguage();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_LOADING_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div
      className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center"
      role="status"
    >
      <BrandMark className="size-12 animate-pulse" />
      <p className="m-0 text-sm text-muted-foreground">{t("loading")}</p>
      {slow && (
        <p className="page-enter m-0 max-w-xs text-sm text-muted-foreground">{t("serverWakingUp")}</p>
      )}
    </div>
  );
}

/*
Sin conexion al abrir la app (por ejemplo, la app instalada sin señal). No se
sabe si hay sesion, asi que no se manda al login: se avisa y se reintenta solo
cuando vuelve la red.
*/
function OfflineScreen() {
  const { t } = useLanguage();
  const { retrySession } = useAuth();
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center">
      <BrandMark className="size-12" />
      <div className="grid max-w-xs gap-1.5">
        <h1 className="m-0 text-lg font-medium">{t("offlineTitle")}</h1>
        <p className="m-0 text-sm text-muted-foreground" role="status">
          {t("offlineText")}
        </p>
      </div>
      <Button variant="outline" onClick={retrySession} className="h-11 sm:h-9">
        {t("offlineRetry")}
      </Button>
    </main>
  );
}

// Pantallas de la app: solo con sesion iniciada.
function RequireAuth({ children }) {
  const { status, loggedOut } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullScreenLoader />;
  if (status === "offline") return <OfflineScreen />;
  if (status === "guest") {
    // Sin sesion, la raiz muestra la pagina de inicio (con botones para entrar).
    if (location.pathname === "/") {
      return (
        <Suspense fallback={<FullScreenLoader />}>
          <Landing />
        </Suspense>
      );
    }
    if (location.pathname.startsWith("/conectar/")) rememberConnect(location.pathname);
    // Si la sesion vencio, despues del login vuelve a la pantalla donde estaba.
    return <Navigate to="/login" replace state={loggedOut ? undefined : { from: location }} />;
  }
  return <ResumeConnect>{children}</ResumeConnect>;
}

// Recien logueado y con una conexion pendiente: vuelve a la pantalla de permiso.
function ResumeConnect({ children }) {
  const location = useLocation();
  const [pending] = useState(() => {
    // Ya volvio sola (login con email): se olvida para no repetirla despues.
    if (location.pathname.startsWith("/conectar/")) return void takePendingConnect();
    return location.pathname === "/" ? takePendingConnect() : null;
  });
  if (pending) return <Navigate to={pending} replace />;
  return children;
}

// Login y registro: si ya hay sesion, a donde queria ir (o al inicio).
function GuestOnly({ children }) {
  const { status } = useAuth();
  const location = useLocation();
  // Mientras se completa el formulario, se precarga la app para entrar sin espera.
  useEffect(() => {
    if (navigator.connection?.saveData) return undefined;
    return whenIdle(loadAppShell, 4000);
  }, []);
  if (status === "loading") return <FullScreenLoader />;
  if (status === "offline") return <OfflineScreen />;
  if (status === "authenticated") {
    const from = location.state?.from;
    return <Navigate to={from ? `${from.pathname}${from.search}` : "/"} replace />;
  }
  return <Suspense fallback={<FullScreenLoader />}>{children}</Suspense>;
}

function App() {
  return (
    <BrowserRouter>
      <Splash />
      <Routes>
        <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
        <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
        <Route path="/verificar" element={<GuestOnly><VerifyEmail /></GuestOnly>} />
        <Route path="/recuperar" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
        {/* Paginas legales: con o sin sesion */}
        <Route path="/terminos" element={<Suspense fallback={<FullScreenLoader />}><Terms /></Suspense>} />
        <Route path="/privacidad" element={<Suspense fallback={<FullScreenLoader />}><Privacy /></Suspense>} />
        {/* Baja de los avisos por email: con o sin sesion (el enlace trae la clave) */}
        <Route path="/baja" element={<Suspense fallback={<FullScreenLoader />}><Unsubscribe /></Suspense>} />
        <Route
          path="/conectar/:id"
          element={
            <RequireAuth>
              <Suspense fallback={<FullScreenLoader />}>
                <Connect />
              </Suspense>
            </RequireAuth>
          }
        />
        <Route
          path="*"
          element={
            <RequireAuth>
              <Suspense fallback={<FullScreenLoader />}>
                <AppShell />
              </Suspense>
            </RequireAuth>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
