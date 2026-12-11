import { useCallback, useState } from "react";
import { CopyIcon, PlugIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useApiData } from "@/hooks/useApiData";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/hooks/useLanguage";
import { useToast } from "@/hooks/useToast";

// Las fechas de las conexiones llegan con hora (timestamp).
const formatDay = (value, locale) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

function Step({ number, children }) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-fg/[0.06] text-xs font-medium">
        {number}
      </span>
      <div className="grid min-w-0 flex-1 gap-2 pt-1">{children}</div>
    </li>
  );
}

/*
Ajustes > Conectar con Claude: como agregar bolsillox como conector (servidor
MCP en /mcp) y las apps ya conectadas, para desconectarlas.
*/
function ConnectorSection({ Section }) {
  const { t, locale } = useLanguage();
  const { toast } = useToast();
  const { user } = useAuth();
  const demo = Boolean(user?.demoExpiresAt);
  const load = useCallback((signal) => (demo ? Promise.resolve([]) : api.listOauthConnections({ signal })), [demo]);
  const { data: connections, reload } = useApiData(load);
  const [removing, setRemoving] = useState(null);
  const url = `${window.location.origin}/mcp`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast(t("mcpCopied"));
    } catch {
      toast(t("errorGeneric"), { variant: "error" });
    }
  }

  async function disconnect(id) {
    setRemoving(id);
    try {
      await api.removeOauthConnection(id);
      toast(t("mcpDisconnected"));
      reload();
    } catch {
      toast(t("errorGeneric"), { variant: "error" });
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Section id="settings-connector" title={t("mcpTitle")} description={t("mcpDescription")}>
      {demo ? (
        <p className="m-0 text-sm text-muted-foreground">{t("mcpDemo")}</p>
      ) : (
        <>
          <ol className="m-0 grid list-none gap-3 p-0 text-sm" aria-label={t("mcpSteps")}>
            <Step number={1}>{t("mcpStep1")}</Step>
            <Step number={2}>
              <span>{t("mcpStep2")}</span>
              <div className="flex min-w-0 items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border bg-fg/[0.03] px-3 py-2 font-mono text-[13px]">
                  {url}
                </code>
                <Button variant="outline" size="icon" onClick={copy} aria-label={t("mcpCopy")} className="size-10 shrink-0 sm:size-9">
                  <CopyIcon aria-hidden="true" />
                </Button>
              </div>
            </Step>
            <Step number={3}>{t("mcpStep3")}</Step>
          </ol>

          <div className="grid gap-2">
            <h3 className="m-0 text-sm font-medium">{t("mcpConnectedTitle")}</h3>
            {connections?.length ? (
              <ul className="m-0 grid list-none gap-2 p-0">
                {connections.map((connection) => {
                  const name = connection.name || t("mcpUnnamed");
                  return (
                    <li key={connection.id} className="flex items-center gap-3 rounded-xl border px-4 py-3">
                      <PlugIcon className="size-4 shrink-0 text-income" aria-hidden="true" />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium">{name}</span>
                        <span className="text-xs text-muted-foreground">
                          {t("mcpConnectedOn", { date: formatDay(connection.createdAt, locale) })}
                          {" · "}
                          {t("mcpLastUsed", { date: formatDay(connection.lastUsedAt, locale) })}
                        </span>
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => disconnect(connection.id)}
                        disabled={removing === connection.id}
                        aria-label={t("mcpDisconnectLabel", { name })}
                      >
                        {t("mcpDisconnect")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              connections && <p className="m-0 text-sm text-muted-foreground">{t("mcpNoConnections")}</p>
            )}
          </div>
        </>
      )}
    </Section>
  );
}

export default ConnectorSection;
