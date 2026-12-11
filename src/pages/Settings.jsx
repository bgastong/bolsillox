import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  CheckIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { CURRENCIES } from "@shared/catalog.js";
import { issuesToFieldErrors, rateSettingsSchema } from "@shared/movementSchema.js";
import AccountSection from "@/components/Account/AccountSection";
import CategoriesSection from "@/components/Categories/CategoriesSection";
import NotificationsSection from "@/components/Settings/NotificationsSection";
import InstallSection from "@/components/Settings/InstallSection";
import ConnectorSection from "@/components/Settings/ConnectorSection";
import ColorsSection from "@/components/Settings/ColorsSection";
import { PageHeader } from "@/components/Movements/MovementBits";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { useLanguage } from "@/hooks/useLanguage";
import { useTheme } from "@/hooks/useTheme";
import { THEME_OPTIONS } from "@/components/Theme/themeOptions";
import { useSettings } from "@/hooks/useSettings";
import { useToast } from "@/hooks/useToast";

const LANGUAGES = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
];

const RATE_SOURCES = ["blue", "mep", "oficial"];

function Section({ id, title, description, children }) {
  return (
    <section aria-labelledby={id} className="surface grid scroll-mt-24 gap-4 rounded-2xl bg-card p-5 sm:p-6">
      <div className="grid gap-1">
        {/* tabIndex -1: el menu del perfil lleva el foco al titulo de la seccion elegida */}
        <h2 id={id} tabIndex={-1} className="m-0 text-lg font-medium outline-none">
          {title}
        </h2>
        {description && <p className="m-0 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

// Opciones tipo "tarjeta" seleccionables (radiogroup accesible).
function OptionCard({ checked, onSelect, title, detail, trailing, disabled }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex min-h-14 w-full touch-manipulation items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        checked
          ? "border-primary/60 bg-primary/[0.07]"
          : "border-input hover:border-fg/20 hover:bg-fg/[0.02]",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full border",
          checked ? "border-primary bg-primary text-primary-foreground" : "border-fg/25",
        )}
      >
        {checked && <CheckIcon className="size-3" strokeWidth={3} />}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-[15px] font-medium sm:text-sm">{title}</span>
        {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
      </span>
      {trailing}
    </button>
  );
}

function RateSettings() {
  const { t, locale } = useLanguage();
  const { toast } = useToast();
  const { rates, ratesError, refreshRates, saveRateSettings } = useSettings();
  const [manual, setManual] = useState(() => (rates?.manualRate ? String(rates.manualRate) : ""));
  const [manualError, setManualError] = useState(null);
  const [busy, setBusy] = useState(false);

  const source = rates?.source ?? "blue";
  const hasApiRates = rates && Object.keys(rates.rates).length > 0;

  async function choose(nextSource, manualValue = rates?.manualRate ?? null) {
    const result = rateSettingsSchema.safeParse({ source: nextSource, manualRate: manualValue ?? "" });
    if (!result.success) {
      setManualError(issuesToFieldErrors(result.error.issues).manualRate ?? "errorGeneric");
      document.getElementById("manual-rate")?.focus();
      return;
    }
    setBusy(true);
    try {
      await saveRateSettings(result.data);
      setManualError(null);
      toast(t("rateSaved"));
    } catch {
      toast(t("errorGeneric"), { variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh() {
    setBusy(true);
    await refreshRates();
    setBusy(false);
  }

  return (
    <Section id="settings-rate" title={t("rateTitle")} description={t("rateDescription")}>
      {(ratesError || (rates && !hasApiRates)) && (
        <p
          role="alert"
          className="m-0 flex items-start gap-2 rounded-xl border border-[color:var(--warn-border)] bg-[color:var(--warn-bg)] px-3 py-2.5 text-sm text-warn-strong"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t("rateUnavailable")}
        </p>
      )}

      <div role="radiogroup" aria-label={t("rateSource")} className="grid gap-2">
        {RATE_SOURCES.map((key) => {
          const data = rates?.rates[key];
          return (
            <OptionCard
              key={key}
              checked={source === key}
              disabled={busy || !data}
              onSelect={() => choose(key)}
              title={t(`rate_${key}`)}
              detail={
                data
                  ? t("rateBuySell", {
                      buy: data.buy ? formatCurrency(data.buy, locale) : "—",
                      sell: formatCurrency(data.sell, locale),
                    })
                  : t("rateNoData")
              }
              trailing={
                data && (
                  <span className="text-base font-medium tabular-nums">
                    {formatCurrency(data.sell, locale)}
                  </span>
                )
              }
            />
          );
        })}
        <OptionCard
          checked={source === "manual"}
          disabled={busy}
          onSelect={() => choose("manual", manual)}
          title={t("rate_manual")}
          detail={t("rateManualHint")}
          trailing={
            rates?.manualRate && (
              <span className="text-base font-medium tabular-nums">
                {formatCurrency(rates.manualRate, locale)}
              </span>
            )
          }
        />
      </div>

      <form
        noValidate
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          choose("manual", manual);
        }}
      >
        <Label htmlFor="manual-rate">{t("rateManualLabel")}</Label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            >
              $
            </span>
            <AmountInput
              id="manual-rate"
                            placeholder="1200"
              value={manual}
              onChange={(event) => {
                setManual(event.target.value);
                if (manualError) setManualError(null);
              }}
              aria-invalid={manualError ? true : undefined}
              aria-describedby={manualError ? "manual-rate-error" : undefined}
              className="pl-7 tabular-nums"
            />
          </div>
          <Button type="submit" variant="outline" disabled={busy}>
            {t("rateUseManual")}
          </Button>
        </div>
        {manualError && (
          <p id="manual-rate-error" role="alert" className="m-0 text-xs text-destructive">
            {t(manualError)}
          </p>
        )}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <p className="m-0 text-xs text-muted-foreground">
          {rates?.fetchedAt
            ? t("rateUpdatedAt", { date: formatDateTime(rates.fetchedAt, locale) })
            : t("rateNeverUpdated")}
        </p>
        <Button variant="ghost" onClick={handleRefresh} disabled={busy}>
          <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
          {t("rateRefresh")}
        </Button>
      </div>
    </Section>
  );
}

function Settings() {
  const { t, language, setLanguage } = useLanguage();
  const { hash, key } = useLocation();

  // /settings#settings-rate (menu del perfil): baja hasta esa seccion y le pasa el foco.
  // key cambia en cada navegacion, asi tambien funciona si ya estabas en Ajustes.
  useEffect(() => {
    if (!hash) return undefined;
    const timer = setTimeout(() => {
      const heading = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!heading) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      heading.closest("section")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      heading.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [hash, key]);
  const { currency, setCurrency, rate } = useSettings();
  const { theme, setTheme } = useTheme();

  return (
    <div className="grid grid-cols-1 gap-5">
      <PageHeader title={t("settingsTitle")} subtitle={t("settingsSubtitle")} />

      <AccountSection Section={Section} />

      <Section
        id="settings-currency"
        title={t("displayCurrencyTitle")}
        description={t("displayCurrencyDescription")}
      >
        <div role="radiogroup" aria-label={t("displayCurrencyTitle")} className="grid gap-2 sm:grid-cols-2">
          {CURRENCIES.map((code) => (
            <OptionCard
              key={code}
              checked={currency === code}
              onSelect={() => setCurrency(code)}
              title={t(`currency_${code}`)}
              detail={code}
              disabled={code === "USD" && !rate}
            />
          ))}
        </div>
        {!rate && <p className="m-0 text-xs text-warn">{t("rateMissingShort")}</p>}
      </Section>

      <RateSettings />

      <CategoriesSection Section={Section} />

      <NotificationsSection Section={Section} />

      <InstallSection Section={Section} />

      <ConnectorSection Section={Section} />

      <Section id="settings-theme" title={t("themeTitle")} description={t("themeDescription")}>
        <div role="radiogroup" aria-label={t("themeTitle")} className="grid gap-2 sm:grid-cols-3">
          {THEME_OPTIONS.map(({ value, icon: Icon, detailKey }) => (
            <OptionCard
              key={value}
              checked={theme === value}
              onSelect={() => setTheme(value)}
              title={t(`theme_${value}`)}
              detail={t(detailKey)}
              trailing={<Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            />
          ))}
        </div>
      </Section>

      <ColorsSection Section={Section} OptionCard={OptionCard} />

      <Section id="settings-language" title={t("language")}>
        <div role="radiogroup" aria-label={t("language")} className="grid gap-2 sm:grid-cols-2">
          {LANGUAGES.map(({ code, label }) => (
            <OptionCard
              key={code}
              checked={language === code}
              onSelect={() => setLanguage(code)}
              title={label}
              detail={code.toUpperCase()}
            />
          ))}
        </div>
      </Section>
    </div>
  );
}

export default Settings;
