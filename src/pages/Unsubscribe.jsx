import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AuthLayout, FormAlert } from "@/components/Auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useLanguage } from "@/hooks/useLanguage";

/*
"Dejar de recibir estos avisos" (/baja?t=<clave>), desde el email de
recordatorio. Pide confirmar con un boton: algunos correos abren los enlaces
solos para revisarlos y eso no debe dar de baja a nadie.
*/
function Unsubscribe() {
  const { t } = useLanguage();
  const [params] = useSearchParams();
  const token = params.get("t");
  const [status, setStatus] = useState(token ? "ready" : "invalid"); // ready | working | done | invalid | error

  async function confirm() {
    setStatus("working");
    try {
      await api.unsubscribe(token);
      setStatus("done");
    } catch (error) {
      setStatus(error.status === 404 ? "invalid" : "error");
    }
  }

  const goApp = (
    <Button asChild variant="outline" className="h-11 sm:h-10">
      <Link to="/">{t("unsubGoApp")}</Link>
    </Button>
  );

  if (status === "done") {
    return (
      <AuthLayout title={t("unsubDoneTitle")} subtitle={t("unsubDoneText")}>
        {goApp}
      </AuthLayout>
    );
  }

  if (status === "invalid") {
    return (
      <AuthLayout title={t("unsubTitle")}>
        <FormAlert>{t("unsubInvalid")}</FormAlert>
        {goApp}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t("unsubTitle")} subtitle={t("unsubText")}>
      <FormAlert>{status === "error" && t("errorGeneric")}</FormAlert>
      <Button size="lg" className="h-12 w-full sm:h-11" onClick={confirm} disabled={status === "working"}>
        {status === "working" ? t("unsubWorking") : t("unsubAction")}
      </Button>
    </AuthLayout>
  );
}

export default Unsubscribe;
