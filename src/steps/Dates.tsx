import { useEffect, useRef, useState } from "react";
import { useBooking, DEFAULT_PROPERTIES, HIDDEN_PROPERTIES } from "../state/booking";
import { nights } from "../lib/format";
import { api } from "../lib/api";
import { stayCoversHoliday, HOLIDAY_MIN_NIGHTS } from "../lib/shaping";
import { t, type TKey } from "../i18n";
import { DateRangePicker } from "../components/DateRangePicker";
import { HeroCarousel } from "../components/HeroCarousel";
import { RatingPill } from "../components/conversion";
import {
  IconArrowRight,
  IconCheck,
  IconLeaf,
  IconMapPin,
  IconMinus,
  IconPalm,
  IconPlus,
  IconSparkles,
  IconUsers,
  IconWave,
} from "../components/icons";

// Hébergements sélectionnables (libellé + accroche + photo, reprise de bambouresort.com).
// `desc` = clé i18n résolue AU RENDU via t() (pas au niveau module, sinon figée en fr
// avant initLang()). `label` = nom propre, non traduit.
type PropertyOption = { key: string; label: string; desc: TKey; image: string };
const ALL_PROPERTY_OPTIONS: PropertyOption[] = [
  { key: "hotel", label: "Hôtel Bambou", desc: "dates.propHotelDesc", image: "/img/properties/hotel.webp" },
  { key: "creole", label: "Culture Créole", desc: "dates.propCreoleDesc", image: "/img/properties/creole.webp" },
  { key: "villas", label: "Villas", desc: "dates.propVillasDesc", image: "/img/properties/villas.webp" },
];
// Villas temporairement masquées des cases à cocher (cf. HIDDEN_PROPERTIES dans booking.tsx).
const PROPERTY_OPTIONS = ALL_PROPERTY_OPTIONS.filter((o) => !HIDDEN_PROPERTIES.includes(o.key));

// Écran de recherche STANDALONE (pas de hero) — moteur de réservation seul,
// entouré d'éléments de réassurance / conversion. Style Airbnb.
export function Dates() {
  const { checkIn, checkOut, adults, children, infants, properties, voucherConfig, setVoucherConfig, setSearch, goTo } =
    useBooking();
  const [form, setForm] = useState({
    checkIn: checkIn || "",
    checkOut: checkOut || "",
    adults: adults || 2,
    children: children || 0,
    infants: infants || 0,
    // Âge de chaque enfant (4-12). OBLIGATOIRE dès qu'il y a des enfants (bloque la recherche).
    // Initialisé à la longueur de `children` : au RETOUR en arrière, `children` est restauré (> 0)
    // alors que les âges ne sont pas mémorisés → sans ce pré-dimensionnement, les pastilles
    // s'affichent mais `setAge` mapperait un tableau vide (clic sans effet). cf. setAge.
    childAges: Array.from({ length: children || 0 }, () => "" as number | ""),
    properties: properties?.length ? properties : DEFAULT_PROPERTIES,
  });
  // Type de séjour : « stay » = Hôtel Bambou / Culture Créole (moteur Mews), « villas » =
  // formulaire dédié (page /villa). En mode villas, pas de sélecteur d'hébergement.
  const [stayType, setStayType] = useState<"stay" | "villas">("stay");
  const [error, setError] = useState("");
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [triedAges, setTriedAges] = useState(false); // a-t-on tenté de valider avec des âges manquants ?
  // Code voucher → charge un booking engine custom (table voucher_configs, éditable au dashboard).
  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherInput, setVoucherInput] = useState("");
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [voucherErr, setVoucherErr] = useState("");

  async function applyVoucher() {
    const code = voucherInput.trim().toUpperCase();
    if (!code) return;
    setVoucherBusy(true);
    setVoucherErr("");
    try {
      const r = await api.resolveVoucher(code);
      if (r.config?.configId) {
        setVoucherConfig({ ...r.config, code });
        setVoucherOpen(false);
        setVoucherInput("");
        setStayType("stay");
      } else {
        setVoucherErr(t("dates.voucherUnknown"));
      }
    } catch {
      setVoucherErr(t("dates.voucherUnknown"));
    } finally {
      setVoucherBusy(false);
    }
  }

  // Âges d'enfants incomplets → bloque la recherche (règle métier : on doit connaître l'âge).
  const agesIncomplete =
    form.children > 0 &&
    (form.childAges.length < form.children || form.childAges.slice(0, form.children).some((a) => a === "" || a == null));

  const n = nights(form.checkIn, form.checkOut);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    // Âge des enfants OBLIGATOIRE (quel que soit le parcours) : on ouvre le sélecteur et on
    // met en évidence les âges manquants tant qu'ils ne sont pas tous renseignés.
    if (agesIncomplete) {
      setTriedAges(true);
      setGuestsOpen(true);
      setError(t("dates.errorChildAges"));
      return;
    }
    // Villas → page dédiée. On reprend les dates + voyageurs saisis (évite la double saisie)
    // et on conserve ?lang=/?cur= (langue & devise).
    if (stayType === "villas") {
      const cur = new URLSearchParams(window.location.search);
      const q = new URLSearchParams();
      if (form.checkIn) q.set("in", form.checkIn);
      if (form.checkOut) q.set("out", form.checkOut);
      q.set("adults", String(form.adults));
      if (form.children) q.set("children", String(form.children));
      if (form.infants) q.set("babies", String(form.infants));
      for (const k of ["lang", "cur"] as const) {
        const v = cur.get(k);
        if (v) q.set(k, v);
      }
      window.location.assign(`/villa?${q.toString()}`);
      return;
    }
    if (!form.checkIn || !form.checkOut) return setError(t("dates.errorSelectDates"));
    if (form.checkOut <= form.checkIn) return setError(t("dates.errorCheckoutAfter"));
    // Fêtes de fin d'année : séjour minimum de 4 nuits (garde-fou si dates restaurées via URL).
    if (nights(form.checkIn, form.checkOut) < HOLIDAY_MIN_NIGHTS && stayCoversHoliday(form.checkIn, form.checkOut))
      return setError(t("dates.errorHolidayMin"));
    setError("");
    setSearch({
      checkIn: form.checkIn,
      checkOut: form.checkOut,
      adults: form.adults,
      children: form.children,
      infants: form.infants,
      // Préserve le code du voucher actif : sans lui, Mews n'est pas interrogé avec le
      // `VoucherCode` → le tarif privé associé (ex. « Père Noël ») n'est pas déverrouillé,
      // et `voucherConfig` restant posé démasque le CSE. Hors voucher → "" (reset d'un code
      // éventuellement restauré via URL).
      voucherCode: voucherConfig?.code ?? "",
      properties: form.properties,
    });
    goTo("results");
  }

  return (
    <HeroCarousel>
      {/* Page de garde : contenu en surimpression sur le carousel plein écran. Colonne
          pleine hauteur — le moteur descend vers le centre, les 3 arguments en bas.
          Tout tient dans un écran (pas de scroll). */}
      <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 pb-12 pt-28 sm:px-8 sm:pt-36">
        {/* En-tête éditorial — texte clair sur la photo */}
        <div className="max-w-2xl">
          <h1 className="font-display text-[2.6rem] leading-[1.05] text-white text-balance drop-shadow-[0_2px_24px_rgba(6,26,45,0.55)] sm:text-6xl">
            {t("dates.title")}
          </h1>
          <p className="mt-3 max-w-xl text-lg leading-snug text-white/85 drop-shadow-[0_1px_16px_rgba(6,26,45,0.5)] sm:text-xl">
            {t("dates.subtitle")}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
            <RatingPill tone="light" />
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-white/90">
              <IconLeaf className="h-4 w-4 text-corail" /> {t("dates.directBooking")}
            </span>
          </div>
        </div>

        {/* Moteur de recherche — juste sous le titre (remonté pour que le calendrier
            s'ouvre dans l'espace libre en dessous, sans scroll) */}
        <form onSubmit={submit} className="relative z-20 mt-6 max-w-4xl rounded-3xl border border-white/50 bg-white/95 p-2.5 shadow-float backdrop-blur sm:p-4">
          {/* Switcher Hébergement / Villas — masqué en mode voucher (contexte imposé par le code). */}
          {!voucherConfig ? (
            <StayTypeSwitcher value={stayType} onChange={setStayType} />
          ) : (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl2 border border-turquoise/40 bg-turquoise/10 px-3 py-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-teal-deep">
                <IconSparkles className="h-4 w-4 text-turquoise" />
                {t("dates.voucherActive", { label: voucherConfig.label })}
              </span>
              <button
                type="button"
                onClick={() => setVoucherConfig(null)}
                className="text-xs font-semibold text-teal-deep/70 underline underline-offset-2 hover:text-teal-deep"
              >
                {t("dates.voucherRemove")}
              </button>
            </div>
          )}

          <div
            className={`grid gap-3 lg:items-stretch ${
              stayType === "villas" || voucherConfig ? "lg:grid-cols-[1.6fr_1fr_auto]" : "lg:grid-cols-[1.1fr_1.6fr_1fr_auto]"
            }`}
          >
            {/* Hébergements (multi-sélection : 1, 2 ou 3) → filtre les logements. Masqué en
                mode villas (pas de dropdown : la sélection se fait sur la page /villa). */}
            {stayType === "stay" && !voucherConfig && (
              <PropertiesField
                options={PROPERTY_OPTIONS}
                selected={form.properties}
                onChange={(props) => setForm((f) => ({ ...f, properties: props }))}
              />
            )}

            {/* Dates (range picker) */}
            <DateRangePicker
              checkIn={form.checkIn}
              checkOut={form.checkOut}
              onChange={(ci, co) => setForm((f) => ({ ...f, checkIn: ci, checkOut: co }))}
            />

            {/* Voyageurs */}
            <GuestsField
              adults={form.adults}
              children={form.children}
              infants={form.infants}
              childAges={form.childAges}
              open={guestsOpen}
              onOpenChange={setGuestsOpen}
              highlightMissing={triedAges}
              onChange={(a, c, i) =>
                setForm((f) => {
                  const childAges = f.childAges.slice(0, c);
                  while (childAges.length < c) childAges.push("");
                  return { ...f, adults: a, children: c, infants: i, childAges };
                })
              }
              onChildAges={(ages) => {
                setForm((f) => ({ ...f, childAges: ages }));
                setError("");
              }}
            />

            {/* Rechercher (hébergement) / Découvrir les villas → /villa */}
            <button type="submit" className="btn-primary h-full min-h-[3.4rem] w-full px-6 lg:w-auto">
              {stayType === "villas" ? t("dates.villasCta") : t("dates.search")} <IconArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2 px-1 text-xs text-ink/55">
            {n > 0 ? (
              <span>{t("dates.nightsGuests", { nights: n, guests: form.adults + form.children })}</span>
            ) : (
              <span>{t("dates.pickDatesHint")}</span>
            )}
          </div>

          {error && <p className="mt-2 px-1 text-sm font-medium text-red-600">{error}</p>}

          {/* Code voucher / congrès → charge le booking engine custom associé. */}
          {stayType === "stay" && !voucherConfig && (
            <div className="mt-2 px-1">
              {!voucherOpen ? (
                <button
                  type="button"
                  onClick={() => setVoucherOpen(true)}
                  className="text-xs font-semibold text-teal-deep/70 underline underline-offset-2 hover:text-teal-deep"
                >
                  {t("dates.voucherToggle")}
                </button>
              ) : (
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={voucherInput}
                      onChange={(e) => {
                        setVoucherInput(e.target.value);
                        setVoucherErr("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void applyVoucher();
                        }
                      }}
                      placeholder={t("dates.voucherPlaceholder")}
                      className="w-44 rounded-lg border border-ink/15 bg-white px-3 py-1.5 text-sm uppercase text-ink outline-none focus:border-turquoise"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => void applyVoucher()}
                      disabled={voucherBusy || !voucherInput.trim()}
                      className="btn-primary px-4 py-1.5 text-sm disabled:opacity-60"
                    >
                      {voucherBusy ? "…" : t("dates.voucherApply")}
                    </button>
                  </div>
                  {voucherErr && <p className="mt-1 text-xs font-medium text-red-600">{voucherErr}</p>}
                </div>
              )}
            </div>
          )}
        </form>

        {/* Espace en bas → place pour l'ouverture du calendrier + pousse les arguments en bas */}
        <div className="flex-1" />

        {/* Arguments de marque — 3 colonnes en surimpression, texte clair */}
        <HeroPromises />
      </div>
    </HeroCarousel>
  );
}

// Arguments de marque, EN SURIMPRESSION sur la photo : simplement EMPILÉS en bas
// (pas de bloc/box) — texte clair avec ombre portée pour rester lisible sur la photo.
// Sur mobile : descriptions masquées pour rester compact.
const PROMISES: { Icon: (p: { className?: string }) => JSX.Element; title: TKey; text: TKey }[] = [
  { Icon: IconWave, title: "dates.promise1Title", text: "dates.promise1Text" },
  { Icon: IconMapPin, title: "dates.promise2Title", text: "dates.promise2Text" },
  { Icon: IconPalm, title: "dates.promise3Title", text: "dates.promise3Text" },
];

function HeroPromises() {
  return (
    <div className="grid max-w-4xl grid-cols-3 gap-3 sm:gap-10">
      {PROMISES.map((p) => (
        <div key={p.title} className="flex flex-col gap-1.5">
          <span className="text-corail drop-shadow-[0_1px_8px_rgba(6,26,45,0.7)]">
            <p.Icon className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold leading-tight text-white [text-shadow:0_1px_12px_rgb(6_26_45_/_0.75)]">
            {t(p.title)}
          </p>
          <p className="hidden text-xs leading-snug text-white/75 [text-shadow:0_1px_10px_rgb(6_26_45_/_0.7)] sm:block">
            {t(p.text)}
          </p>
        </div>
      ))}
    </div>
  );
}

// Switcher horizontal « Hébergement / Villas » (segmented control). Le mode villas
// masque le sélecteur d'hébergement et redirige vers la page /villa au submit.
function StayTypeSwitcher({
  value,
  onChange,
}: {
  value: "stay" | "villas";
  onChange: (v: "stay" | "villas") => void;
}) {
  const opts: { key: "stay" | "villas"; label: TKey }[] = [
    { key: "stay", label: "dates.tabStay" },
    { key: "villas", label: "dates.tabVillas" },
  ];
  return (
    <div role="group" aria-label={t("dates.stayType")} className="mb-3 inline-flex rounded-full bg-marine/[0.06] p-1">
      {opts.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            aria-pressed={on}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
              on ? "bg-marine text-white shadow-sm" : "text-marine/55 hover:text-marine"
            }`}
          >
            {t(o.label)}
          </button>
        );
      })}
    </div>
  );
}

// Sélecteur d'hébergements (popover multi-sélection ; au moins 1 coché).
function PropertiesField({
  options,
  selected,
  onChange,
}: {
  options: PropertyOption[];
  selected: string[];
  onChange: (keys: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const count = selected.length;
  const summary =
    count >= options.length
      ? t("dates.allProperties")
      : options
          .filter((o) => selected.includes(o.key))
          .map((o) => o.label)
          .join(", ");

  function toggle(key: string) {
    const has = selected.includes(key);
    if (has && selected.length === 1) return; // garder au moins un hébergement
    onChange(has ? selected.filter((k) => k !== key) : [...selected, key]);
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 rounded-2xl border border-ink/15 bg-white px-4 py-3 text-left transition hover:border-turquoise"
      >
        <IconMapPin className="h-4 w-4 shrink-0 text-turquoise" />
        <span className="min-w-0">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-teal-deep/60">{t("dates.propertyLabel")}</span>
          <span className="block truncate text-sm font-medium text-ink">{summary}</span>
        </span>
      </button>
      {open && (
        <div className="absolute left-0 z-50 mt-2 w-80 max-w-[calc(100vw-2.5rem)] animate-scale-in rounded-2xl border border-ink/10 bg-white p-1.5 shadow-float">
          <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-marine/40">
            {t("dates.yourProperties")}
          </p>
          {options.map((o) => {
            const on = selected.includes(o.key);
            return (
              <button
                key={o.key}
                type="button"
                onClick={() => toggle(o.key)}
                aria-pressed={on}
                className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition ${
                  on ? "bg-corail/10" : "hover:bg-cream"
                }`}
              >
                <span
                  className={`h-12 w-12 shrink-0 overflow-hidden rounded-xl ring-2 transition ${
                    on ? "ring-corail" : "ring-black/5"
                  }`}
                >
                  <img src={o.image} alt="" className="h-full w-full object-cover" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-marine">{o.label}</span>
                  <span className="block truncate text-xs text-marine/55">{t(o.desc)}</span>
                </span>
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border transition ${
                    on ? "border-corail bg-corail text-white" : "border-marine/25 text-transparent"
                  }`}
                >
                  <IconCheck className="h-3.5 w-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Sélecteur de voyageurs (popover avec compteurs).
// 3 catégories : Adultes (13+), Enfants (4-12, comptés), Bébés en berceau (–4 ans,
// gratuits ET NON décomptés → affichés à part + note « kit bébé »).
function GuestsField({
  adults,
  children,
  infants,
  childAges,
  open,
  onOpenChange,
  highlightMissing,
  onChange,
  onChildAges,
}: {
  adults: number;
  children: number;
  infants: number;
  childAges: (number | "")[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  highlightMissing: boolean;
  onChange: (adults: number, children: number, infants: number) => void;
  onChildAges: (ages: (number | "")[]) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const total = adults + children; // bébés non décomptés → hors total « voyageurs »
  // Âge de chaque enfant (4-11) : une PASTILLE par âge → 1 seul tap (au lieu d'un menu
  // déroulant = 2 taps). Le tableau `childAges` est piloté par le parent (obligatoire).
  // Robuste même si `childAges` est plus court que `children` (ex. retour en arrière) : on
  // reconstruit un tableau à la longueur `children` avant d'écrire l'âge au rang i, pour que le
  // clic sur une pastille soit TOUJOURS pris en compte (sinon .map sur un tableau vide = no-op).
  const setAge = (i: number, age: number) =>
    onChildAges(Array.from({ length: children }, (_, j) => (j === i ? age : childAges[j] ?? "")));

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOpenChange(false);
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open, onOpenChange]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className="flex w-full items-center gap-2.5 rounded-2xl border border-ink/15 bg-white px-4 py-3 text-left transition hover:border-turquoise"
      >
        <IconUsers className="h-4 w-4 shrink-0 text-turquoise" />
        <span className="min-w-0">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-teal-deep/60">{t("dates.guests")}</span>
          <span className="block truncate text-sm font-medium text-ink">
            {t("dates.guestsCount", { count: total })}
            {infants > 0 ? ` · ${t("dates.babiesShort", { count: infants })}` : ""}
          </span>
        </span>
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2.5rem)] animate-scale-in rounded-2xl border border-ink/10 bg-white p-4 shadow-float">
          <Stepper label={t("dates.adults")} sub={t("dates.adultsSub")} value={adults} min={1} max={12} onChange={(v) => onChange(v, children, infants)} />
          <div className="my-3 h-px bg-ink/10" />
          <Stepper label={t("dates.children")} sub={t("dates.childrenSub")} value={children} min={0} max={10} onChange={(v) => onChange(adults, v, infants)} />
          {children > 0 && (
            <div className="mt-3 space-y-2.5">
              <p className="text-[11px] font-medium text-ink/45">{t("dates.childAgeIntro")}</p>
              {Array.from({ length: children }).map((_, i) => {
                const missing = highlightMissing && (childAges[i] === "" || childAges[i] == null);
                return (
                  <div key={i}>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-sm text-ink/70">{t("dates.childAgeOf", { n: i + 1 })}</span>
                      {missing && <span className="text-[11px] font-semibold text-red-500">{t("dates.childAgeRequired")}</span>}
                    </div>
                    {/* Pastilles d'âge : 1 tap, réparties sur une seule ligne (flex-1).
                        Teinte rouge tant que l'âge n'est pas choisi (bloquant). */}
                    <div className="flex gap-1">
                      {Array.from({ length: 9 }, (_, k) => k + 4).map((age) => {
                        const sel = childAges[i] === age;
                        return (
                          <button
                            key={age}
                            type="button"
                            aria-label={t("dates.childAgeYears", { age })}
                            aria-pressed={sel}
                            onClick={() => setAge(i, age)}
                            className={`h-9 flex-1 rounded-lg text-sm font-semibold tabular-nums transition ${
                              sel
                                ? "bg-corail text-white shadow-sm"
                                : missing
                                  ? "bg-red-50 text-ink/70 ring-1 ring-red-300 hover:bg-red-100"
                                  : "bg-sand/70 text-ink/75 hover:bg-sand"
                            }`}
                          >
                            {age}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="my-3 h-px bg-ink/10" />
          <Stepper label={t("dates.babies")} sub={t("dates.babiesSub")} value={infants} min={0} max={6} onChange={(v) => onChange(adults, children, v)} />
          {infants > 0 && (
            <div className="mt-3 rounded-xl border border-turquoise/30 bg-turquoise/5 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-teal-deep">
                <span aria-hidden>👶</span> {t("dates.babyKitTitle")}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-marine/70">{t("dates.babyKitNote")}</p>
            </div>
          )}
          <button type="button" onClick={() => onOpenChange(false)} className="btn-primary mt-4 w-full py-2 text-sm">
            {t("dates.guestsDone")}
          </button>
        </div>
      )}
    </div>
  );
}

function Stepper({
  label,
  sub,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  sub: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <div>
        <p className="font-medium text-ink">{label}</p>
        <p className="text-xs text-ink/50">{sub}</p>
      </div>
      <div className="flex items-center gap-3">
        <StepBtn label={t("dates.decrease", { label: label.toLowerCase() })} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <IconMinus className="h-4 w-4" />
        </StepBtn>
        <span className="w-5 text-center font-semibold tabular-nums text-ink">{value}</span>
        <StepBtn label={t("dates.increase", { label: label.toLowerCase() })} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <IconPlus className="h-4 w-4" />
        </StepBtn>
      </div>
    </div>
  );
}

function StepBtn({ children, onClick, disabled, label }: { children: React.ReactNode; onClick: () => void; disabled: boolean; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-8 w-8 place-items-center rounded-full border border-ink/20 text-teal-deep transition hover:border-turquoise hover:text-turquoise disabled:opacity-30"
    >
      {children}
    </button>
  );
}
