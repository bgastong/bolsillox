import { useCallback, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckIcon, Loader2Icon, PlugZapIcon, XIcon } from "lucide-react";
import { AuthLayout, FormAlert } from "@/components/Auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useApiData } from "@/hooks/useApiData";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/hooks/useLanguage";

function Permission({ allowed, children }) {
  const Icon = allowed ? CheckIcon : XIcon;
  return (
    <li className="flex items-start gap-2.5">
      <Icon
        className={allowed ? "mt-0.5 size-4 shrink-0 text-income" : "mt-0.5 size-4 shrink-0 text-[color:var(--text-4)]"}
        aria-hidden="true"
      />
      <span className={allowed ? undefined : "text-muted-foreground"}>{children}</span>
    </li>
  );
}

function Expired() {
  const { t } = useLanguage();
  return (
    <AuthLayout title={t("connectExpiredTitle")} subtitle={t("connectExpiredText")}>
      <Button asChild variant="outline" className="h-11 sm:h-10">
        <Link to="/">{t("connectBackHome")}</Link>
      </Button>
    </AuthLayout>
  );
}

/*
Pantalla de permiso del conector MCP (/conectar/<id>): una app como Claude
pide usar la cuenta. Al permitir o cancelar se vuelve a la app (ver server/oauth.js).
*/
function Connect() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { id } = useParams();
  const load = useCallback(() => api.getOauthRequest(id), [id]);
  const { data, error } = useApiData(load);
  const [leaving, setLeaving] = useState(null); // "allow" | "deny" mientras se vuelve a la app
  const [failure, setFailure] = useState(null);

  if (error?.status === 404 || failure === "oauth_request_not_found") return <Expired />;

  const name = data?.client.name || t("connectUnknownApp");
  const host = data?.client.redirectHost;
  const demo = Boolean(user?.demoExpiresAt);

  async function decide(approve) {
    setLeaving(approve ? "allow" : "deny");
    setFailure(null);
    try {
      const { redirectTo } = await api.decideOauthRequest(id, approve);
      window.location.assign(redirectTo);
    } catch (problem) {
      setLeaving(null);
      setFailure(problem.code);
    }
  }

  return (
    <AuthLayout
      title={t("connectTitle", { name })}
      subtitle={data ? t("connectSubtitle", { name }) : null}
    >
      {!data ? (
        error ? (
          <FormAlert>{t("errorGeneric")}</FormAlert>
        ) : (
          <div className="grid gap-3" aria-busy="true">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        )
      ) : demo ? (
        <>
          <p className="m-0 text-sm text-muted-foreground">{t("connectDemoText")}</p>
          <Button variant="outline" className="h-11 sm:h-10" onClick={() => decide(false)} disabled={Boolean(leaving)}>
            {t("connectDeny")}
          </Button>
        </>
      ) : (
        <>
          <div className="grid gap-3 text-sm">
            <p className="m-0 flex items-center gap-2 font-medium">
              <PlugZapIcon className="size-4 text-[color:var(--text-3)]" aria-hidden="true" />
              {t("connectCan")}
            </p>
            <ul className="m-0 grid list-none gap-2 p-0">
              <Permission allowed>{t("connectPermRead")}</Permission>
              <Permission allowed>{t("connectPermWrite")}</Permission>
              <Permission allowed={false}>{t("connectPermNoDelete")}</Permission>
            </ul>
          </div>
          <FormAlert>{failure && t("errorGeneric")}</FormAlert>
          <div className="grid gap-2">
            <Button size="lg" className="h-12 w-full sm:h-11" onClick={() => decide(true)} disabled={Boolean(leaving)}>
              {leaving === "allow" && <Loader2Icon className="animate-spin" data-icon="inline-start" aria-hidden="true" />}
              {leaving === "allow" ? t("connectAllowing") : t("connectAllow")}
            </Button>
            <Button variant="ghost" className="h-11 w-full sm:h-10" onClick={() => decide(false)} disabled={Boolean(leaving)}>
              {t("connectDeny")}
            </Button>
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground" role="status">
            {leaving ? t("connectRedirecting", { host }) : `${t("connectAs", { email: user?.email })} ${t("connectReturn", { host })}`}
          </p>
        </>
      )}
    </AuthLayout>
  );
}

export default Connect;
