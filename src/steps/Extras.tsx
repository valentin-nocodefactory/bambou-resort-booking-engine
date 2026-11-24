import { useEffect, useMemo, useState } from "react";
import { useBooking } from "../state/booking";
import { t } from "../i18n";
import { money } from "../lib/format";
import { layoutProducts, upgradeRooms, isIncludedMealExtra, isChildBirthdayProduct } from "../lib/shaping";
import { StepLayout } from "../components/StepLayout";
import { UpsellCard } from "../components/UpsellCard";
import { IconArrowRight, IconCheck, IconSparkles } from "../components/icons";

export function Extras() {
  const {
    products,
    productIds,
    toggleProduct,
    airportTransfer,
    setAirportTransfer,
    imageBaseUrl,
    checkIn,
    checkOut,
    nightsCount,
    guestsCount,
    selectedRoom,
    selectedRate,
    selectedCombo,
    selectedProducts,
    childBirthday,
    setChildBirthday,
    availableRooms,
    grandTotal,
    goTo,
  } = useBooking();

  const [bdayError, setBdayError] = useState(false);

  useEffect(() => {
    if (!selectedRoom || !selectedRate) goTo("results");
  }, [selectedRoom, selectedRate, goTo]);

  // Déco anniversaire ENFANT sélectionnée → on exige l'âge + le sexe (envoyés en note Mews).
  const needsChildBirthday = useMemo(
    () => selectedProducts.some((p) => isChildBirthdayProduct(p.name)),
    [selectedProducts],
  );
  const childBirthdayComplete = childBirthday.age.trim() !== "" && childBirthday.sex !== "";

  // Passage au paiement : bloqué tant que les précisions anniversaire enfant manquent.
  function tryContinue() {
    if (needsChildBirthday && !childBirthdayComplete) {
      setBdayError(true);
      return;
    }
    goTo("payment");
  }

  // On n'affiche QUE les extras de l'hébergement de la chambre choisie (step 2) :
  // un produit d'une autre config Mews est refusé à la réservation. De plus, à l'Hôtel
  // Bambou (demi-pension incluse), on masque les extras petit-déjeuner / dîner redondants
  // — sauf le petit-déjeuner flottant. Culture Créole & Villas montrent tout.
  const groups = useMemo(() => {
    const visible = products.filter(
      (p) =>
        (!p.property || p.property === selectedRoom?.property) &&
        !isIncludedMealExtra(p, selectedRoom?.property),
    );
    return layoutProducts(visible, selectedRoom?.property);
  }, [products, selectedRoom]);

  // Retour : combo → directement aux infos (surclassement sauté). Sinon vers le surclassement
  // s'il y en avait, sinon vers les infos. Comparaison à palier de tarif égal (cf. upgradeRooms).
  const back = selectedCombo
    ? "guest"
    : upgradeRooms(availableRooms, selectedRoom, selectedRate).length > 0
      ? "upgrade"
      : "guest";

  return (
    <StepLayout
      title={t("extras.title")}
      subtitle={t("extras.subtitle")}
      onBack={() => goTo(back)}
      backLabel={t("extras.backLabel")}
    >
      <div className="space-y-6">
        {productIds.length > 0 && (
          <p className="inline-flex items-center gap-2 text-sm text-ink/60">
            <IconSparkles className="h-4 w-4 text-creole" />
            {t("extras.selectedCount", { count: productIds.length })}
          </p>
        )}

        {/* Service Bambou (HORS Mews) : simple case à cocher « transfert aéroport ».
            N'entre pas dans le total ni la résa Mews — booléen envoyé à n8n (relance). */}
        <section>
          <div className="mb-3 flex items-center gap-3">
            <span className="h-5 w-1 rounded-full bg-turquoise" />
            <h2 className="font-display text-lg text-teal-deep">{t("extras.serviceSection")}</h2>
          </div>
          <button
            type="button"
            onClick={() => setAirportTransfer(!airportTransfer)}
            aria-pressed={airportTransfer}
            className={`flex w-full items-start gap-3 rounded-xl2 border p-4 text-left transition ${
              airportTransfer
                ? "border-turquoise bg-turquoise/5 ring-1 ring-turquoise"
                : "border-ink/12 bg-white hover:border-turquoise/60"
            }`}
          >
            <span
              className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border transition ${
                airportTransfer ? "border-turquoise bg-turquoise text-white" : "border-ink/25 text-transparent"
              }`}
            >
              <IconCheck className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-xl leading-none" aria-hidden>
                  ✈️
                </span>
                <span className="font-semibold text-marine">{t("extras.transferTitle")}</span>
              </span>
              <span className="mt-1 block text-sm leading-relaxed text-ink/60">{t("extras.transferDesc")}</span>
            </span>
            <span className="shrink-0 rounded-full bg-cream px-2 py-0.5 text-[11px] font-medium text-teal-deep/70">
              {t("extras.transferBadge")}
            </span>
          </button>
        </section>

        {groups.length > 0 ? (
          <div className="space-y-7">
            {groups.map((g) => (
              <section key={g.key}>
                <div className="mb-3 flex items-center gap-3">
                  <span className="h-5 w-1 rounded-full bg-creole" />
                  <h2 className="font-display text-lg text-teal-deep">{g.label}</h2>
                  <span className="text-xs text-ink/40">
                    {t("extras.optionCount", { count: g.items.length })}
                  </span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {g.items.map((p) => (
                    <UpsellCard
                      key={p.id}
                      product={p}
                      imageBaseUrl={imageBaseUrl}
                      selected={productIds.includes(p.id)}
                      property={selectedRoom?.property}
                      checkIn={checkIn}
                      checkOut={checkOut}
                      nightsCount={nightsCount}
                      guestsCount={guestsCount}
                      onToggle={() => toggleProduct(p.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="card p-8 text-center text-sm text-ink/60">
            {t("extras.none")}
          </div>
        )}

        {/* Précisions « anniversaire enfant » : affichées dès que l'extra déco anniversaire enfant
            est sélectionné. Âge + sexe OBLIGATOIRES → transmis en note de réservation Mews. */}
        {needsChildBirthday && (
          <section className="rounded-2xl border border-creole/30 bg-creole/5 p-5">
            <div className="mb-3 flex items-center gap-2.5">
              <span className="text-2xl leading-none" aria-hidden>
                🎂
              </span>
              <div>
                <h2 className="font-display text-lg text-teal-deep">{t("extras.childBdayTitle")}</h2>
                <p className="text-xs text-ink/60">{t("extras.childBdaySubtitle")}</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink/80">{t("extras.childBdayAge")}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={17}
                    step={1}
                    value={childBirthday.age}
                    onChange={(e) => setChildBirthday({ age: e.target.value.replace(/\D/g, "").slice(0, 2) })}
                    placeholder={t("extras.childBdayAgePlaceholder")}
                    className="field-input w-24"
                    aria-label={t("extras.childBdayAge")}
                  />
                  <span className="text-sm text-ink/55">{t("extras.childBdayYears")}</span>
                </div>
              </label>
              <div>
                <span className="mb-1 block text-sm font-medium text-ink/80">{t("extras.childBdaySex")}</span>
                <div className="flex gap-2">
                  {([
                    ["fille", "extras.childBdayGirl"],
                    ["garcon", "extras.childBdayBoy"],
                  ] as const).map(([val, key]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setChildBirthday({ sex: val })}
                      aria-pressed={childBirthday.sex === val}
                      className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-medium transition ${
                        childBirthday.sex === val
                          ? "border-turquoise bg-turquoise/10 text-teal-deep ring-1 ring-turquoise"
                          : "border-ink/15 bg-white text-ink/70 hover:border-turquoise/60"
                      }`}
                    >
                      {t(key)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {bdayError && !childBirthdayComplete && (
              <p className="mt-3 text-xs font-medium text-red-600">{t("extras.childBdayError")}</p>
            )}
          </section>
        )}

        {/* Barre d'action collante : toujours visible sans scroller */}
        <div className="sticky bottom-0 z-20 mt-2 border-t border-ink/10 bg-cream/95 py-3 backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-xs text-ink/55">{t("extras.total")}</span>
              <span className="font-display text-lg text-teal-deep">{money(grandTotal)}</span>
              <span className="ml-1 text-[11px] text-ink/45">{t("extras.taxesIncl")}</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={tryContinue} className="btn-link hidden sm:inline-flex">
                {t("extras.skip")}
              </button>
              <button type="button" onClick={tryContinue} className="btn-primary">
                {t("extras.continueToPayment")} <IconArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </StepLayout>
  );
}
