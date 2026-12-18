import { useEffect, useMemo, useState } from "react";
import { useBooking, HIDDEN_PROPERTIES } from "../state/booking";
import { api, errorMessage } from "../lib/api";
import { fmtDate } from "../lib/format";
import { buildRooms, buildCombos, splitOccupancy, coupDeCoeurRoomId, type Combo } from "../lib/shaping";
import type { AvailabilityResponse, ShapedRate, ShapedRoom } from "../types/mews";
import { RoomCard } from "../components/RoomCard";
import { ComboCard } from "../components/ComboCard";
import { GroupLeadForm } from "../components/GroupLeadForm";
import { RoomDetailDrawer } from "../components/RoomDetailDrawer";
import { InlineUpsell } from "../components/UpsellCard";
import { RatingPill, UrgencyBanner } from "../components/conversion";
import { IconCalendar, IconUsers, IconChevron, IconMail } from "../components/icons";
import { t } from "../i18n";

export function Results() {
  const {
    hotel,
    imageBaseUrl,
    products,
    checkIn,
    checkOut,
    adults,
    children,
    infants,
    voucherCode,
    voucherConfig,
    properties,
    nightsCount,
    roomId,
    rateId,
    selectedRoom,
    selectRoomRate,
    selectCombo,
    hydrateSelection,
    setAvailableRooms,
    setProperties,
    toggleProduct,
    productIds,
    goTo,
  } = useBooking();

  const [data, setData] = useState<AvailabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openRoom, setOpenRoom] = useState<ShapedRoom | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Combos 2 chambres (groupe trop grand pour une seule chambre). null = non calculé.
  const [combos, setCombos] = useState<Combo[] | null>(null);
  const [combosLoading, setCombosLoading] = useState(false);
  // Accordéons « autres hébergements » (ouverts/fermés par clé d'hébergement).
  const [openProps, setOpenProps] = useState<string[]>([]);
  const toggleProp = (key: string) =>
    setOpenProps((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));

  // Garde-fou : pas de dates → retour à l'écran de recherche.
  useEffect(() => {
    if (!checkIn || !checkOut) goTo("dates");
  }, [checkIn, checkOut, goTo]);

  // Mode voucher : on interroge UNIQUEMENT la config du booking engine custom (sinon les 3
  // hébergements standard). Résolu dans le state depuis le code voucher saisi.
  const voucherOverride = voucherConfig
    ? { voucherConfigId: voucherConfig.configId, voucherProperty: voucherConfig.property }
    : {};

  // On interroge TOUS les hébergements (pas de filtre `properties` côté requête) :
  // le filtre est appliqué à l'affichage, ce qui permet de compter les hébergements
  // NON cochés dispos et de les proposer en teaser (bascule instantanée, sans refetch).
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .availability({ checkIn, checkOut, adults, children, infants, voucherCode, ...voucherOverride })
      .then((res) => alive && setData(res))
      .catch((e) => alive && setError(errorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkIn, checkOut, adults, children, infants, voucherCode, voucherConfig?.configId, reloadKey]);

  // Toutes les chambres dispos (tous hébergements), taguées par `property`.
  const allRooms = useMemo(
    () => (data ? buildRooms(data, hotel, { adults, children, infants }, { allowExcludedRates: !!voucherConfig }) : []),
    [data, hotel, adults, children, infants, voucherConfig],
  );

  // Filtre d'affichage : hébergements cochés (une chambre sans property reste visible).
  const rooms = useMemo(
    () => allRooms.filter((r) => !r.property || properties.includes(r.property)),
    [allRooms, properties],
  );

  // Combos 2 chambres : proposés UNIQUEMENT pour un groupe ≥ 4 pers AVEC au moins un enfant
  // (4 adultes sans enfant → pas de combo ; 3 adultes + 1 enfant → combo), EN ALTERNATIVE aux
  // chambres seules. Le combo est TOUJOURS 1 Découverte « Lit double » + 1 « Lits simples »
  // (cf. buildCombos). On refait 1-2 appels dispo à la demi-occupation → prix exact par chambre.
  useEffect(() => {
    const guests = adults + children;
    if (loading || error || !data || guests < 4 || children < 1) {
      setCombos(null);
      return;
    }
    const split = splitOccupancy(adults, children, infants);
    if (!split) {
      setCombos(null);
      return;
    }
    let alive = true;
    setCombosLoading(true);
    const same = split.big.adults === split.small.adults && split.big.children === split.small.children;
    const fetchOcc = (o: typeof split.big) =>
      api.availability({ checkIn, checkOut, adults: o.adults, children: o.children, infants: o.infants, voucherCode, ...voucherOverride });
    Promise.all(same ? [fetchOcc(split.big)] : [fetchOcc(split.big), fetchOcc(split.small)])
      .then((results) => {
        if (!alive) return;
        const bigRes = results[0];
        if (!bigRes) return setCombos([]);
        const smallRes = same ? bigRes : results[1] ?? bigRes;
        setCombos(buildCombos(bigRes, smallRes, hotel, split.big, split.small, properties, { allowExcludedRates: !!voucherConfig }));
      })
      .catch(() => alive && setCombos([]))
      .finally(() => alive && setCombosLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, data, adults, children, infants, checkIn, checkOut, voucherCode, voucherConfig?.configId, hotel, properties]);

  // Coup de cœur (mise en avant) — RÈGLE MÉTIER selon les hébergements cochés + nb de voyageurs.
  const featuredId = useMemo(
    () => coupDeCoeurRoomId(rooms, properties, adults + children),
    [rooms, properties, adults, children],
  );

  // Teaser : hébergements NON cochés mais dispos sur ces dates (nom + nombre).
  const teasers = useMemo(() => {
    // Villas temporairement masquées des recommandations (cf. HIDDEN_PROPERTIES dans booking.tsx).
    const labels: { key: string; label: string }[] = (hotel?.Properties ?? []).filter(
      (p) => !HIDDEN_PROPERTIES.includes(p.key),
    );
    return labels
      .filter((p) => !properties.includes(p.key))
      .map((p) => ({ ...p, count: allRooms.filter((r) => r.property === p.key).length }))
      .filter((p) => p.count > 0);
  }, [hotel, properties, allRooms]);

  // Aucun logement dispo dans les hébergements cochés → on ouvre AUTOMATIQUEMENT les
  // accordéons « aussi disponibles sur vos dates » (les seuls résultats à montrer).
  // Déps = longueurs (primitives) → ne se ré-exécute pas à chaque rendu, donc ne rouvre
  // pas si l'utilisateur en referme un.
  useEffect(() => {
    if (!loading && rooms.length === 0 && teasers.length > 0) {
      setOpenProps(teasers.map((tz) => tz.key));
    }
  }, [loading, rooms.length, teasers.length]);

  // Publie la liste visible pour l'étape de surclassement (upsell chambre après Guest).
  useEffect(() => {
    if (rooms.length) setAvailableRooms(rooms);
  }, [rooms, setAvailableRooms]);

  // Réhydrate la sélection depuis l'URL (lien partagé / retour arrière) — depuis
  // TOUTES les chambres, même si l'hébergement de la chambre n'est pas coché.
  useEffect(() => {
    if (!selectedRoom && roomId && allRooms.length) {
      const room = allRooms.find((r) => r.categoryId === roomId);
      const rate = room?.rates.find((rt) => rt.rateId === rateId) ?? room?.rates[0] ?? null;
      if (room && rate) {
        hydrateSelection(room, rate);
        // Le lien partageait une chambre d'un hébergement décoché → on l'affiche.
        if (room.property && !properties.includes(room.property)) setProperties([...properties, room.property]);
      }
    }
  }, [allRooms, roomId, rateId, selectedRoom, hydrateSelection, properties, setProperties]);

  const search = { checkIn, checkOut, adults, children };

  // Grand groupe (7 pers. et +) : aucun hébergement ni combo ne tient tout le groupe → on
  // affiche directement le formulaire « logement de groupe » (lead → dashboard + e-mail n8n).
  const largeGroup = adults + children >= 7;

  // Combo en cours de calcul : pour un groupe famille (≥ 4 pers. dont ≥ 1 enfant, ≥ 2 adultes),
  // l'effet « combos » lance 1–2 requêtes dispo SUPPLÉMENTAIRES APRÈS la 1re. Entre la fin de
  // la 1re requête (vide) et le démarrage de ces requêtes, il y a un rendu où `combosLoading`
  // est encore false et `combos` encore null → sans ce garde-fou, l'EmptyBox « aucune dispo »
  // clignotait avant de laisser place au skeleton puis au résultat. On traite donc ce court
  // intervalle comme « en cours ». (L'effet fixe TOUJOURS `combos` à une valeur non-null quand
  // il aboutit pour ce profil → pas de skeleton infini.)
  const combosAttemptable = adults >= 2 && adults + children >= 4 && children >= 1;
  const combosPending = !!data && combosAttemptable && combos === null;

  function choose(room: ShapedRoom, rate: ShapedRate) {
    selectRoomRate(room, rate);
    setOpenRoom(null);
    goTo("guest");
  }

  // Combo : parcours simplifié → on saute le surclassement (Guest redirige vers Extras).
  function chooseCombo(combo: Combo) {
    selectCombo(combo);
    goTo("guest");
  }

  // Upsell inline : un extra de l'hébergement de la 1re chambre (sinon il serait
  // refusé à la réservation, cf. produits rattachés à une config Mews).
  const inlineProduct = products.find((p) => !p.property || p.property === rooms[0]?.property) ?? null;

  return (
    <div className="mx-auto max-w-5xl px-5 py-8">
      {/* Barre de recherche / résumé */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl2 border border-ink/10 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink/80">
          <span className="inline-flex items-center gap-1.5">
            <IconCalendar className="h-4 w-4 text-turquoise" />
            {fmtDate(checkIn)} → {fmtDate(checkOut)}
            <span className="text-ink/45">
              · {t("results.nights", { count: nightsCount })}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <IconUsers className="h-4 w-4 text-turquoise" />
            {t("results.adults", { count: adults })}
            {children > 0 ? `, ${t("results.children", { count: children })}` : ""}
            {infants > 0 ? `, ${t("results.infants", { count: infants })}` : ""}
          </span>
        </div>
        <button type="button" onClick={() => goTo("dates")} className="btn-link">
          {t("results.editSearch")}
        </button>
      </div>

      {!loading && !error && rooms.length > 0 && (
        <div className="mt-5">
          <UrgencyBanner />
        </div>
      )}

      {largeGroup ? (
        <GroupLeadForm />
      ) : (
      <>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink sm:text-3xl">
            {rooms.length > 0 ? t("results.availableCount", { count: rooms.length }) : t("results.ourAccommodations")}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink/55">
            <RatingPill />
            <span>{t("results.subtitle")}</span>
          </div>
        </div>
      </div>

      {/* États */}
      {loading && <SkeletonList />}

      {!loading && error && <ErrorBox message={error} onRetry={() => setReloadKey((k) => k + 1)} />}

      {!loading && !error && rooms.length === 0 &&
        (combosLoading || combosPending ? (
          <SkeletonList />
        ) : combos && combos.length > 0 ? (
          <div className="mt-6">
            <div className="mb-4">
              <h2 className="font-display text-xl text-ink">{t("combo.heading")}</h2>
              <p className="mt-1 text-sm text-ink/60">{t("combo.subheading")}</p>
            </div>
            <div className="space-y-4">
              {combos.slice(0, 4).map((c) => (
                <ComboCard key={c.key} combo={c} imageBaseUrl={imageBaseUrl} onChoose={chooseCombo} />
              ))}
            </div>
          </div>
        ) : (
          <EmptyBox onModify={() => goTo("dates")} />
        ))}

      {!loading && !error && rooms.length > 0 && (
        <div className="mt-5 space-y-4">
          {rooms.map((room, i) => (
            <div key={room.categoryId} className="space-y-4">
              <RoomCard
                room={room}
                imageBaseUrl={imageBaseUrl}
                nightsCount={nightsCount}
                featured={room.categoryId === featuredId}
                onDetails={() => setOpenRoom(room)}
              />
              {/* Suggestion d'upsell inline après la 1re carte */}
              {i === 0 && inlineProduct && (
                <InlineUpsell
                  product={inlineProduct}
                  added={productIds.includes(inlineProduct.id)}
                  onToggle={() => toggleProduct(inlineProduct.id)}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Groupe nombreux : combo 2 chambres proposé EN ALTERNATIVE, sous les chambres seules. */}
      {!loading && !error && rooms.length > 0 && combos && combos.length > 0 && (
        <div className="mt-8">
          <div className="mb-4">
            <h2 className="font-display text-xl text-ink">{t("combo.altHeading")}</h2>
            <p className="mt-1 text-sm text-ink/60">{t("combo.altSubheading")}</p>
          </div>
          <div className="space-y-4">
            {combos.slice(0, 4).map((c) => (
              <ComboCard key={c.key} combo={c} imageBaseUrl={imageBaseUrl} onChoose={chooseCombo} />
            ))}
          </div>
        </div>
      )}

      {/* Autres hébergements dispos sur ces dates — accordéons, EN BAS. */}
      {!loading && !error && teasers.length > 0 && (
        <div className="mt-10">
          <h2 className="font-display text-xl text-ink">{t("results.alsoAvailable")}</h2>
          <div className="mt-3 space-y-3">
            {teasers.map((x) => {
              const isOpen = openProps.includes(x.key);
              const propRooms = allRooms.filter((r) => r.property === x.key);
              return (
                <div key={x.key} className="overflow-hidden rounded-xl2 border border-ink/10 bg-white shadow-card">
                  <button
                    type="button"
                    onClick={() => toggleProp(x.key)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-cream"
                  >
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-display text-lg text-ink">{x.label}</span>
                      <span className="text-sm font-normal text-teal-deep/60">
                        · {t("results.availableSuffix", { count: x.count })}
                      </span>
                    </span>
                    <IconChevron
                      className={`h-5 w-5 shrink-0 text-teal-deep transition-transform ${isOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                  {isOpen && (
                    <div className="space-y-4 border-t border-ink/10 bg-cream/40 p-4">
                      {propRooms.map((room) => (
                        <RoomCard
                          key={room.categoryId}
                          room={room}
                          imageBaseUrl={imageBaseUrl}
                          nightsCount={nightsCount}
                          onDetails={() => setOpenRoom(room)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      </>
      )}

      {openRoom && (
        <RoomDetailDrawer
          room={openRoom}
          imageBaseUrl={imageBaseUrl}
          search={search}
          nightsCount={nightsCount}
          onClose={() => setOpenRoom(null)}
          onSelectRate={(rate) => choose(openRoom, rate)}
        />
      )}
    </div>
  );
}

function SkeletonList() {
  return (
    <div className="mt-5 space-y-4">
      {/* Repère explicite « on interroge l'hôtel en direct » : l'appel dispo Mews peut
          prendre 1–3 s ; sans ce bandeau, l'attente (surtout si ça finit en « aucune
          dispo ») passe pour une lenteur plutôt que pour une recherche en cours. */}
      <div className="flex items-center gap-2.5 text-sm text-ink/60" role="status" aria-live="polite">
        <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-turquoise/25 border-t-turquoise" />
        {t("results.searching")}
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="card flex animate-pulse flex-col overflow-hidden sm:flex-row">
          <div className="aspect-[4/3] w-full bg-sand sm:aspect-auto sm:w-64" />
          <div className="flex-1 space-y-3 p-5">
            <div className="h-5 w-1/3 rounded bg-sand" />
            <div className="h-3 w-3/4 rounded bg-sand/70" />
            <div className="h-3 w-2/3 rounded bg-sand/70" />
            <div className="mt-6 h-9 w-40 rounded-full bg-sand" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mt-6 rounded-xl2 border border-red-200 bg-red-50 p-6 text-center">
      <p className="font-medium text-red-700">{message}</p>
      <button type="button" onClick={onRetry} className="btn-primary mt-4">
        {t("results.retry")}
      </button>
    </div>
  );
}

// Email d'accueil pour l'inscription en liste d'attente (affiché quand aucune chambre n'est dispo).
const WAITLIST_EMAIL = "reservation@hotelbambou.fr";

function EmptyBox({ onModify }: { onModify: () => void }) {
  return (
    <div className="mt-6 rounded-xl2 border border-ink/10 bg-white p-8 text-center shadow-card sm:p-10">
      <p className="font-display text-xl text-ink">{t("results.emptyTitle")}</p>
      <p className="mt-2 text-sm text-ink/60">{t("results.emptyBody")}</p>
      <a
        href={`mailto:${WAITLIST_EMAIL}`}
        className="mt-1.5 inline-block font-display text-lg text-teal-deep underline decoration-turquoise/50 underline-offset-4 transition hover:text-turquoise"
      >
        {WAITLIST_EMAIL}
      </a>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
        <a href={`mailto:${WAITLIST_EMAIL}`} className="btn-primary">
          {t("results.waitlistCta")} <IconMail className="h-4 w-4" />
        </a>
        <button
          type="button"
          onClick={onModify}
          className="text-sm font-semibold text-ink/60 underline underline-offset-4 transition hover:text-ink"
        >
          {t("results.editSearch")}
        </button>
      </div>
    </div>
  );
}
