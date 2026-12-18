// Shaping des réponses Mews en objets prêts pour l'UI.
// Règles clés (vérifiées sur la demo) :
//  • Groupement par RoomCategoryId.
//  • Prix « à partir de » = min des GrossValue NON-NULL (certains combos → null).
//  • Tarifs triés prix croissant ; le moins cher = « Meilleur prix ».
//  • MaxPrice = prix barré (avant remise) éventuel.

import type {
  AvailabilityResponse,
  HotelConfig,
  Product,
  RateGroup,
  ShapedProduct,
  ShapedRate,
  ShapedRoom,
} from "../types/mews";
import { loc, toUtc } from "./format";
import { getLang } from "./lang";
import { t, type TKey } from "../i18n";

const grossOf = (a: { EUR?: { GrossValue: number | null } } | undefined | null): number | null => {
  const g = a?.EUR?.GrossValue;
  return typeof g === "number" ? g : null;
};

// Taxe de séjour incluse dans le tarif = ligne(s) à TVA 0 % du breakdown Mews (vérifié :
// Hôtel 1,20 € / Créole 1,70 € par adulte/nuit). TVA 0 % → gross = net. Renvoyée telle
// quelle par Mews (jamais « en dur ») pour l'occupation recherchée. null si absente.
function taxeSejourGross(amount: unknown): number | null {
  const items = (
    amount as { EUR?: { Breakdown?: { Items?: { TaxRateCode?: string; NetValue?: number; TaxValue?: number }[] } } } | null
  )?.EUR?.Breakdown?.Items;
  if (!Array.isArray(items)) return null;
  const gross = items
    .filter((i) => typeof i?.TaxRateCode === "string" && /-0%$/.test(i.TaxRateCode))
    .reduce((s, i) => s + (i.NetValue ?? 0) + (i.TaxValue ?? 0), 0);
  return gross > 0 ? +gross.toFixed(2) : null;
}

// Supplément « réveillon » inclus dans le tarif = ligne(s) TVA 8,5 % du breakdown Mews
// (repas/gala de fin d'année, TVA « normale » Martinique). Vérifié : Créole normal → 8,5 %
// vaut 0 €, réveillon St-Sylvestre → 300 €. L'API Distributor ne nomme PAS le produit → on
// détecte le supplément par ce taux, et on le nomme via les dates côté récap. null si absent.
function reveillonSupplementGross(amount: unknown): number | null {
  const items = (
    amount as { EUR?: { Breakdown?: { Items?: { TaxRateCode?: string; NetValue?: number; TaxValue?: number }[] } } } | null
  )?.EUR?.Breakdown?.Items;
  if (!Array.isArray(items)) return null;
  const gross = items
    .filter((i) => typeof i?.TaxRateCode === "string" && /-8\.5%$/.test(i.TaxRateCode))
    .reduce((s, i) => s + (i.NetValue ?? 0) + (i.TaxValue ?? 0), 0);
  return gross > 0 ? +gross.toFixed(2) : null;
}

// Tarifs NON réservables depuis ce booking engine (ex. « Tarif Partenaires Actif
// (CSE,COS,Asso.) », réservé à un canal dédié) → exclus des résultats.
const EXCLUDED_RATE = /\bcse\b|partenaire|\bcos\b/i;
export const isBookingExcludedRate = (name: string): boolean => EXCLUDED_RATE.test(name);

// Bungalow Harmonie : chambres réservées aux voyageurs de 12 ans et + (déjà indiqué dans le
// nom Mews « 12 ans et + »). Règle EN DUR par nom → masquée dès qu'il y a un mineur dans la
// recherche (enfant 4-12 ou bébé <4), l'app ne connaissant que des tranches, pas l'âge exact.
const AGE_12_PLUS_ONLY = /harmonie/i;
export const isAgeRestrictedRoom = (name: string): boolean => AGE_12_PLUS_ONLY.test(name);

// Repas déjà INCLUS dans le tarif, par hébergement (→ tags « inclus » sur la carte et le
// détail chambre) :
//  • Hôtel Bambou   : demi-pension → petit-déjeuner + dîner
//  • Culture Créole : petit-déjeuner
//  • Villas         : rien d'inclus
export function includedMeals(room: { property?: string | null }): ("breakfast" | "dinner")[] {
  if (room.property === "hotel") return ["breakfast", "dinner"];
  if (room.property === "creole") return ["breakfast"];
  return [];
}

export function buildRooms(
  avail: AvailabilityResponse,
  hotel: HotelConfig | null,
  occupancy: { adults?: number; children?: number; infants?: number } = {},
  // Mode voucher : le code voucher EST le canal dédié des tarifs partenaires (CSE/COS/Asso.)
  // → on ne les exclut plus (c'est tout l'intérêt du booking engine associé au voucher).
  opts: { allowExcludedRates?: boolean } = {},
): ShapedRoom[] {
  const rateById = new Map(avail.Rates.map((r) => [r.Id, r]));
  const groupById = new Map<string, RateGroup>(avail.RateGroups.map((g) => [g.Id, g]));
  const categoryById = new Map((hotel?.RoomCategories ?? []).map((c) => [c.Id, c]));

  // Tarif « Partenaires (CSE,COS,Asso.) » : masqué par défaut (cf. EXCLUDED_RATE). En mode
  // voucher, on ne le révèle QUE si le code ne déverrouille pas déjà SON propre tarif privé
  // (ex. « Père Noël », IsPrivate=true) : dans ce cas, ce tarif privé EST l'offre du voucher
  // et le CSE n'a pas à remonter. Les anciens vouchers « accès CSE » (sans tarif privé dédié)
  // continuent, eux, d'afficher le tarif Partenaires.
  const hasPrivateRate = avail.Rates.some((r) => r?.IsPrivate === true);
  const revealPartnerRate = !!opts.allowExcludedRates && !hasPrivateRate;

  const rooms: ShapedRoom[] = [];

  for (const rca of avail.RoomCategoryAvailabilities) {
    // Meilleur prix par tarif (min sur toutes les occupations renvoyées).
    const byRate = new Map<
      string,
      { total: number | null; perNight: number | null; max: number | null; citySejour: number | null; reveillon: number | null }
    >();

    for (const occ of rca.RoomOccupancyAvailabilities ?? []) {
      for (const p of occ.Pricing ?? []) {
        const total = grossOf(p.Price?.TotalAmount);
        if (total == null) continue; // ⚠️ ignorer les GrossValue null
        const perNight = grossOf(p.Price?.AverageAmountPerNight);
        const max = grossOf(p.MaxPrice?.TotalAmount);
        const citySejour = taxeSejourGross(p.Price?.TotalAmount);
        const reveillon = reveillonSupplementGross(p.Price?.TotalAmount);
        const prev = byRate.get(p.RateId);
        if (!prev || (prev.total != null && total < prev.total)) {
          byRate.set(p.RateId, { total, perNight, max, citySejour, reveillon });
        }
      }
    }

    const rates: ShapedRate[] = [];
    for (const [rateId, price] of byRate) {
      const rate = rateById.get(rateId);
      const name = loc(rate?.Name, "Tarif");
      if (!revealPartnerRate && isBookingExcludedRate(name)) continue; // CSE/partenaires : masqué (sauf voucher sans tarif privé dédié)
      const group = rate ? groupById.get(rate.RateGroupId) : undefined;
      rates.push({
        rateId,
        rateGroupId: rate?.RateGroupId ?? "",
        name,
        description: loc(rate?.Description ?? null, ""),
        isPrivate: rate?.IsPrivate ?? false,
        totalGross: price.total,
        perNightGross: price.perNight,
        // n'afficher le prix barré que s'il est strictement supérieur au prix réel
        maxGross: price.max != null && price.total != null && price.max > price.total ? price.max : null,
        citySejour: price.citySejour,
        reveillonGross: price.reveillon,
        settlement: {
          type: group?.SettlementType ?? "Automatic",
          action: group?.SettlementAction ?? "ChargeCreditCard",
          isAutomatic: (group?.SettlementType ?? "Automatic") === "Automatic",
        },
      });
    }

    // En règle générale on ne propose QUE des tarifs payables EN LIGNE : règlement `Automatic`
    // (→ Mews renvoie un PaymentRequestId → redirection carte). Les tarifs en règlement `Manual`
    // (« paiement à l'arrivée ») sont normalement exclus : pas de résa sans paiement.
    // EXCEPTION (mode voucher) : on laisse passer les tarifs `Manual` pour qu'ils soient VISIBLES
    // (ex. tarif privé « Père Noël » configuré en paiement à l'arrivée dans Mews). ⚠️ Le tunnel de
    // paiement reste en ligne — finaliser une résa sur un tel tarif peut échouer tant que son
    // règlement n'est pas basculé « en ligne » dans Mews. Le moteur public reste online-only.
    const payableRates = opts.allowExcludedRates ? rates : rates.filter((r) => r.settlement.isAutomatic);
    if (!payableRates.length) continue; // aucun tarif présentable → chambre non proposée

    payableRates.sort((a, b) => (a.totalGross ?? Infinity) - (b.totalGross ?? Infinity));
    const fromGross = payableRates[0]?.totalGross ?? null;

    const cat = categoryById.get(rca.RoomCategoryId);
    // Catégorie renvoyée par getAvailability mais ABSENTE du catalogue configuration/get
    // (catégorie masquée / edge Mews) → aucune donnée présentable (nom, photo,
    // hébergement) → on l'ignore plutôt que d'afficher une carte « Hébergement » vide.
    if (!cat) continue;
    const name = loc(cat.Name, "Hébergement");
    // Capacité TOTALE = couchages « capacité » (NormalBedCount) + « capacité supplémentaire »
    // (ExtraBedCount). ⚠️ Mews renvoie ET chiffre les chambres SANS filtrer par occupation
    // (une recherche 4 pers. renvoie même des chambres 2 pers.) → on écarte ICI toute chambre
    // trop petite pour le nombre de voyageurs (adultes + enfants ; les bébés en berceau ne
    // comptent pas). Capacité inconnue (0) → on ne filtre pas (on n'écarte pas à tort).
    const capacity = (cat.NormalBedCount ?? 0) + (cat.ExtraBedCount ?? 0);
    const guests = (occupancy.adults ?? 0) + (occupancy.children ?? 0);
    if (capacity > 0 && guests > 0 && capacity < guests) continue;
    // Chambres « Gran Kay Famille » : proposées UNIQUEMENT pour les recherches de 4 voyageurs
    // et plus (règle métier client) — masquées en dessous.
    if (guests > 0 && guests < 4 && /gran\s*kay.*famille/i.test(name)) continue;
    // Bungalow Harmonie : réservé aux 12 ans et + → masqué dès qu'un mineur est dans la
    // recherche (enfant 4-12 ou bébé <4). Règle EN DUR, par nom (cf. isAgeRestrictedRoom).
    if (isAgeRestrictedRoom(name) && ((occupancy.children ?? 0) > 0 || (occupancy.infants ?? 0) > 0)) continue;
    rooms.push({
      categoryId: rca.RoomCategoryId,
      name,
      description: loc(cat.Description ?? null, ""),
      imageIds: cat?.ImageIds ?? [],
      normalBedCount: cat?.NormalBedCount ?? 0,
      extraBedCount: cat?.ExtraBedCount ?? 0,
      spaceType: cat?.SpaceType ?? "Room",
      availableRoomCount: rca.AvailableRoomCount,
      capacity,
      rates: payableRates,
      fromGross,
      property: cat?.Property ?? null,
    });
  }

  // Cartes triées « à partir de » croissant (les sans-prix en dernier).
  rooms.sort((a, b) => (a.fromGross ?? Infinity) - (b.fromGross ?? Infinity));
  return rooms;
}

// ── Combos 2 chambres (familles) ─────────────────────────────────────────────
// RÈGLE MÉTIER : le combo est TOUJOURS 1 Bungalow Découverte « Lit double » (grande moitié)
// + 1 Bungalow Découverte « Lits simples » (petite moitié). Jamais 2 chambres identiques,
// jamais une autre catégorie que Découverte. On répartit le groupe en 2 demi-occupations et on
// tarife CHAQUE chambre à SA demi-occupation (repas par personne → prix exact). Parcours
// simplifié : pas de surclassement par chambre, 1 seul paiement (cf. Results/booking).
// Déclenchement (cf. Results) : groupe ≥ 4 pers. AVEC au moins un enfant.

export type Occ = { adults: number; children: number; infants: number };
export type ComboRoom = { room: ShapedRoom; rate: ShapedRate; occupancy: Occ };
// Palier tarifaire COMMUN aux 2 chambres (même rateGroup des deux côtés). Le client bascule les
// DEUX chambres ensemble (flex ⇄ non remboursable…) — jamais une chambre dans un palier et
// l'autre dans un autre.
export type ComboRateOption = {
  rateGroupId: string;
  name: string; // nom localisé du tarif → libellé du sélecteur
  aRate: ShapedRate; // tarif de la chambre A (Lit double) pour ce palier
  bRate: ShapedRate; // tarif de la chambre B (Lits simples) pour ce palier
  totalGross: number; // somme des 2 chambres pour ce palier
  isAutomatic: boolean; // règlement en ligne (sinon paiement à l'arrivée)
};
export type Combo = {
  key: string;
  property: string;
  a: ComboRoom; // palier SÉLECTIONNÉ (défaut : le moins cher) — ce que consomme tout l'aval
  b: ComboRoom;
  totalGross: number;
  rateOptions: ComboRateOption[]; // paliers communs, du moins cher au plus cher (toggle de la carte)
};

// Répartition d'un groupe en 2 demi-occupations (A = la plus grande moitié). Chaque chambre
// doit avoir ≥ 1 adulte (Mews exige AdultCount ≥ 1) → combo possible seulement si adults ≥ 2.
// Les bébés en berceau (gratuits, non décomptés) vont tous dans la chambre A. null sinon.
export function splitOccupancy(adults: number, children: number, infants: number): { big: Occ; small: Occ } | null {
  if (adults < 2) return null;
  const total = adults + children;
  const bigCount = Math.ceil(total / 2);
  const smallCount = Math.floor(total / 2);
  const adultsBig = Math.ceil(adults / 2);
  const adultsSmall = adults - adultsBig; // ≥ 1 car adults ≥ 2
  const childrenBig = bigCount - adultsBig;
  const childrenSmall = smallCount - adultsSmall;
  if (childrenBig < 0 || childrenSmall < 0) return null; // garde-fou (ne devrait pas arriver)
  return {
    big: { adults: adultsBig, children: childrenBig, infants },
    small: { adults: adultsSmall, children: childrenSmall, infants: 0 },
  };
}

// Construit LE combo Découverte (Lit double + Lits simples) à partir des dispos tarifées pour
// CHACUNE des 2 demi-occupations. `allowedProperties` : restreint aux hébergements cochés.
export function buildCombos(
  availBig: AvailabilityResponse,
  availSmall: AvailabilityResponse,
  hotel: HotelConfig | null,
  bigOcc: Occ,
  smallOcc: Occ,
  allowedProperties: string[] | null,
  opts: { allowExcludedRates?: boolean } = {},
): Combo[] {
  const roomsBig = buildRooms(availBig, hotel, bigOcc, opts); // chambres qui tiennent la grande moitié
  const roomsSmall = buildRooms(availSmall, hotel, smallOcc, opts); // … la petite moitié

  // Chambre utilisable dans un combo : hébergement coché, ≥ 1 tarif payable, un prix, et ≥ 1
  // chambre physique dispo. Les 2 chambres du combo sont de catégories DIFFÉRENTES (Lit double
  // ≠ Lits simples) → il suffit de 1 dispo de CHACUNE (et non 2 de la même catégorie).
  const usable = (r: ShapedRoom) =>
    !!r.property &&
    (!allowedProperties || allowedProperties.includes(r.property)) &&
    !!r.rates[0] &&
    r.fromGross != null &&
    (r.availableRoomCount ?? 0) >= 1;
  const isDecouverte = (r: ShapedRoom) => /d[ée]couverte/i.test(r.name);
  const isDouble = (r: ShapedRoom) => /lit\s*double/i.test(r.name);
  const isSimple = (r: ShapedRoom) => /lits?\s*simples?/i.test(r.name);

  // roomsBig/roomsSmall sont triées « à partir de » croissant → on prend la Découverte la moins
  // chère de chaque type. Grande moitié = Lit double ; petite moitié = Lits simples.
  const dbl = roomsBig.find((r) => usable(r) && isDecouverte(r) && isDouble(r));
  const sgl = roomsSmall.find((r) => usable(r) && isDecouverte(r) && isSimple(r));
  if (!dbl || !sgl) return [];
  const property = dbl.property;
  if (!property || property !== sgl.property || !dbl.rates[0] || !sgl.rates[0] || dbl.fromGross == null || sgl.fromGross == null) {
    return [];
  }

  // Paliers tarifaires COMMUNS aux 2 chambres : appariés par `rateGroupId` (les 2 Découverte
  // partagent les mêmes groupes de tarifs côté Mews). Le client bascule les 2 chambres sur le
  // MÊME palier (flexible / non remboursable…). Triés du moins cher au plus cher.
  const sglByGroup = new Map<string, ShapedRate>();
  for (const r of sgl.rates) if (r.rateGroupId && !sglByGroup.has(r.rateGroupId)) sglByGroup.set(r.rateGroupId, r);
  const rateOptions: ComboRateOption[] = [];
  const seen = new Set<string>();
  for (const aRate of dbl.rates) {
    const gid = aRate.rateGroupId;
    if (!gid || seen.has(gid)) continue;
    const bRate = sglByGroup.get(gid);
    if (!bRate || aRate.totalGross == null || bRate.totalGross == null) continue;
    seen.add(gid);
    rateOptions.push({
      rateGroupId: gid,
      name: aRate.name,
      aRate,
      bRate,
      totalGross: aRate.totalGross + bRate.totalGross,
      isAutomatic: aRate.settlement.isAutomatic,
    });
  }
  rateOptions.sort((x, y) => x.totalGross - y.totalGross);

  // Palier par défaut = le moins cher (comportement historique). Repli si aucun groupe commun
  // (cas limite) : le tarif le moins cher de CHAQUE chambre, en 1 palier non basculable.
  const def = rateOptions[0];
  const aRate = def ? def.aRate : dbl.rates[0];
  const bRate = def ? def.bRate : sgl.rates[0];
  const totalGross = def ? def.totalGross : dbl.fromGross + sgl.fromGross;

  return [
    {
      key: property + "|decouverte-double-simple",
      property,
      a: { room: dbl, rate: aRate, occupancy: bigOcc },
      b: { room: sgl, rate: bRate, occupancy: smallOcc },
      totalGross,
      rateOptions,
    },
  ];
}

// Coup de cœur (mise en avant, badge « Coup de cœur voyageurs ») — RÈGLE MÉTIER EN DUR selon
// les hébergements cochés dans la recherche ET le nombre de voyageurs (adultes + enfants) :
//  • Tous les hébergements  → Bungalow Évasion    (1-2 pers.)
//  • Hôtel Bambou seul      → Bungalow Sérénité   (1-2), Bungalow Découverte (3),
//                             Chambre Gran Kay classique Famille (4 et +)
//  • Culture Créole seul    → Bungalow Panorama   (1-2 pers.)
// Renvoie l'id de la 1re chambre correspondante PARMI celles affichées (dispo), ou null.
export function coupDeCoeurRoomId(rooms: ShapedRoom[], properties: string[], guests: number): string | null {
  const hasHotel = properties.includes("hotel");
  const hasCreole = properties.includes("creole");
  let re: RegExp | null = null;
  if (hasHotel && hasCreole) {
    if (guests <= 2) re = /[ée]vasion/i;
  } else if (hasHotel) {
    re = guests <= 2 ? /s[ée]r[ée]nit[ée]/i : guests === 3 ? /d[ée]couverte/i : /gran\s*kay/i;
  } else if (hasCreole) {
    if (guests <= 2) re = /panorama/i;
  }
  if (!re) return null;
  return rooms.find((r) => re!.test(r.name))?.categoryId ?? null;
}

// Option de surclassement : la chambre + le tarif du MÊME palier que celui choisi.
export type UpgradeOption = { room: ShapedRoom; rate: ShapedRate };

// Chambres proposées en surclassement : dans le même hébergement, plus chères que le tarif
// choisi À PALIER ÉGAL (ex. si l'on a pris Flexible, on compare au Flexible des autres
// chambres — pas à leur tarif le moins cher). Triées, limitées aux 4 meilleures.
// Différentiel = tarif iso-palier de l'autre chambre − tarif choisi.
export function upgradeRooms(
  rooms: ShapedRoom[],
  current: ShapedRoom | null,
  selected: ShapedRate | null,
): UpgradeOption[] {
  if (!current || !selected) return [];
  const currentTotal = selected.totalGross ?? 0;
  return rooms
    // Surclassement DANS le même groupe (Hôtel Bambou / Culture Créole / Villas) — pas de croisement.
    .filter((r) => r.categoryId !== current.categoryId && r.property === current.property)
    .map((r) => {
      // Tarif du MÊME palier (rateGroupId) dans l'autre chambre — le moins cher de ce palier ;
      // repli : le même tarif exact (rateId) si le groupe n'est pas retrouvé.
      const rate =
        r.rates
          .filter((x) => selected.rateGroupId && x.rateGroupId === selected.rateGroupId)
          .sort((a, b) => (a.totalGross ?? Infinity) - (b.totalGross ?? Infinity))[0] ??
        r.rates.find((x) => x.rateId === selected.rateId) ??
        null;
      return { room: r, rate };
    })
    .filter((o): o is UpgradeOption => !!o.rate && o.rate.totalGross != null && o.rate.totalGross > currentTotal + 0.5)
    .sort((a, b) => (a.rate.totalGross ?? 0) - (b.rate.totalGross ?? 0))
    .slice(0, 4);
}

// Bénéfices d'un surclassement vs la chambre courante (chips localisées).
export function upgradeBenefits(from: ShapedRoom, to: ShapedRoom): string[] {
  const out: string[] = [];
  const SPACE_RANK: Record<string, number> = { Bed: 0, Room: 1, Suite: 2, Apartment: 3, Villa: 4 };
  if ((SPACE_RANK[to.spaceType] ?? 1) > (SPACE_RANK[from.spaceType] ?? 1))
    out.push(t("upgradeBenefit.space", { label: spaceLabel(to.spaceType) }));
  const capDelta = to.capacity - from.capacity;
  if (capDelta > 0) out.push(t("upgradeBenefit.capacity", { count: to.capacity, delta: capDelta }));
  const bedDelta = to.normalBedCount + to.extraBedCount - (from.normalBedCount + from.extraBedCount);
  if (bedDelta > 0) out.push(t("upgradeBenefit.beds", { count: bedDelta }));
  if (!out.length) out.push(t("upgradeBenefit.comfort"));
  return out.slice(0, 3);
}

// Libellés localisés (FR/EN) des types d'espace Mews.
const SPACE_LABELS: Record<string, { fr: string; en: string }> = {
  Room: { fr: "Chambre", en: "Room" },
  Apartment: { fr: "Appartement", en: "Apartment" },
  Villa: { fr: "Villa", en: "Villa" },
  Bed: { fr: "Lit", en: "Bed" },
  Dorm: { fr: "Dortoir", en: "Dorm" },
  Suite: { fr: "Suite", en: "Suite" },
};
export const spaceLabel = (s: string) => SPACE_LABELS[s]?.[getLang()] ?? s;

// Tags « bénéfice client » d'une chambre — RÈGLE EN DUR, basée sur le NOM de la chambre
// UNIQUEMENT (on n'en invente pas d'autres). Un bungalow = UN tag distinctif :
//   • nom contient « Panorama »               → Vue exceptionnelle (picto étincelles)
//   • nom contient « Infini »                 → Vue mer         (picto vagues)
//   • nom contient « Évasion »                → Vue jardin      (picto feuille)
//   • nom contient « Sérénité »               → Sans vis-à-vis  (picto feuille)
//   • nom contient « Harmonie »               → 1er étage       (picto escalier)
//   • nom contient « Découverte »             → Plain-pied       (picto maison)
//   • nom contient « Accessibilité »          → Accès PMR        (picto fauteuil roulant)
// Renvoie des clés → l'UI mappe libellé (i18n) + picto SVG.
export function roomBenefits(room: { name: string }): string[] {
  const name = room.name;
  const out: string[] = [];
  if (/panorama/i.test(name)) out.push("exceptional");
  if (/infini/i.test(name)) out.push("sea");
  if (/[ée]vasion/i.test(name)) out.push("garden");
  if (/s[ée]r[ée]nit[ée]/i.test(name)) out.push("quiet");
  if (/harmonie/i.test(name)) out.push("floor");
  // Chambres « Accessibilité » : picto fauteuil roulant (PMR) plutôt que « Plain-pied »
  // (l'accès PMR implique le plain-pied, mais l'info utile est l'accessibilité handicapés).
  if (/accessibilit[ée]/i.test(name)) out.push("accessible");
  else if (/d[ée]couverte/i.test(name)) out.push("ground");
  return out;
}

// Produits → upsells. On retient les extras optionnels avec un prix EUR.
export function shapeProducts(hotel: HotelConfig | null, lang = "fr-FR"): ShapedProduct[] {
  if (!hotel?.Products) return [];
  return hotel.Products.filter((p: Product) => !p.AlwaysIncluded && typeof p.Prices?.EUR === "number" && p.Prices.EUR > 0)
    .map((p) => ({
      id: p.Id,
      name: loc(p.Name, "Extra").trim(),
      description: loc(p.Description ?? null, ""),
      priceEur: p.Prices.EUR,
      chargingMode: p.ChargingMode ?? "",
      imageId: p.ImageId,
      property: p.Property ?? null,
    }))
    // dédup par (hébergement + nom) : un même extra existe dans plusieurs configs avec
    // des Id distincts → on garde une entrée PAR hébergement (sinon on mélange les configs).
    .filter(
      (p, i, arr) =>
        arr.findIndex((q) => q.property === p.property && q.name.toLowerCase() === p.name.toLowerCase()) === i,
    )
    .sort((a, b) => a.priceEur - b.priceEur);
}

// Catégorisation heuristique des extras par mots-clés (Mews n'expose pas les noms
// de catégories de produits). Robuste pour la demo comme pour la prod.
// labelKey = clé i18n (résolue via t() À CHAQUE rendu, cf. productCategory) → libellés
// localisés FR/EN (les visiteurs EN voyaient auparavant des titres de section en français).
const PRODUCT_CATEGORIES: { key: string; labelKey: TKey; test: RegExp }[] = [
  {
    key: "food",
    labelKey: "prodCat.food",
    test: /breakfast|petit.?d[ée]j|d[ée]jeuner|d[îi]ner|dinner|repas|food|beverage|boisson|burger|beer|bi[èe]re|brunch|pension|menu|caf[ée]|wine|vin|champagne|snack|fr[üu]hst[üu]ck/i,
  },
  {
    key: "wellness",
    labelKey: "prodCat.wellness",
    test: /spa|massage|soin|wellness|sauna|hammam|jacuzzi|beaut[ée]|fitness|yoga|d[ée]tente/i,
  },
  {
    key: "activities",
    labelKey: "prodCat.activities",
    test: /tour|excursion|ticket|billet|disney|visite|activit|plong[ée]e|catamaran|snorkel|kayak|jet.?ski|randonn[ée]e|ski|golf|cours|exp[ée]rience/i,
  },
  {
    key: "transfer",
    labelKey: "prodCat.transfer",
    test: /transfer|transfert|navette|shuttle|taxi|a[ée]roport|airport|voiture|parking/i,
  },
  {
    key: "services",
    labelKey: "prodCat.services",
    test: /housekeeping|m[ée]nage|nettoyage|cleaning|pet|animal|linge|lin(?:n)?en|laundry|blanchisserie|membership|conciergerie|lit b[ée]b[ée]|baby|crib|check|wifi|bed/i,
  },
];

// Forfait boisson « 1er prix » d'un hébergement : le plus petit crédit boisson dispo
// (pré-sélectionné pour les visiteurs US/Canada). null si l'hébergement n'en propose pas.
export function cheapestDrinkProduct(products: ShapedProduct[], property: string | null): ShapedProduct | null {
  return (
    products
      .filter(
        (p) =>
          (!p.property || p.property === property) &&
          /boisson|drink|beverage|forfait|cr[ée]dit/i.test(`${p.name} ${p.description}`),
      )
      .sort((a, b) => a.priceEur - b.priceEur)[0] ?? null
  );
}

// Repas déjà « inclus » à l'Hôtel Bambou : la demi-pension y comprend le petit-déjeuner
// ET le dîner → ces extras STANDARD sont redondants et MASQUÉS quand la chambre choisie
// appartient à l'Hôtel Bambou. Exceptions GARDÉES (expériences premium, pas un simple
// repas) : petit-déjeuner FLOTTANT en mer et dîner SUR LA PLAGE. Le déjeuner / pension
// complète (midi) N'est PAS inclus → conservé. Culture Créole & Villas (demi-pension NON
// incluse) montrent tous les extras.
const MEAL_KEEP = /flottant|floating|plage|beach/i; // expériences premium : jamais masquées
const IS_BREAKFAST = /petit.?d[ée]j|breakfast|fr[üu]hst[üu]ck/i;
const IS_DINNER = /d[îi]ner|dinner/i;

// Un extra repas est-il REDONDANT car déjà inclus dans le tarif de l'hébergement (cf.
// includedMeals) → à masquer des extras ? Hôtel : petit-déj + dîner ; Culture Créole :
// petit-déj ; Villas : rien. Le déjeuner (midi) n'est jamais inclus → conservé. Exceptions
// premium (petit-déj flottant, dîner sur la plage) : toujours gardées.
export function isIncludedMealExtra(p: ShapedProduct, property: string | null | undefined): boolean {
  const hay = `${p.name} ${p.description}`;
  if (MEAL_KEEP.test(hay)) return false;
  const meals = includedMeals({ property });
  return (meals.includes("breakfast") && IS_BREAKFAST.test(hay)) || (meals.includes("dinner") && IS_DINNER.test(hay));
}

// ── Nuits de réveillon (Noël 24/12, Saint-Sylvestre 31/12) ──────────────────
// La nuit du (mois/jour) est-elle passée sur place ? Vrai si cette date fait partie des
// nuits du séjour [checkIn, checkOut) — c.-à-d. qu'on est présent CE soir-là. Sert au récap
// pour indiquer « dîner de réveillon inclus » (le supplément est inclus dans le tarif Mews).
export function stayCoversNight(checkIn: string, checkOut: string, month: number, day: number): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}/.test(checkOut)) return false;
  const end = new Date(`${checkOut}T00:00:00`);
  const d = new Date(`${checkIn}T00:00:00`);
  for (let i = 0; i < 400 && d < end; i++) {
    if (d.getMonth() + 1 === month && d.getDate() === day) return true;
    d.setDate(d.getDate() + 1);
  }
  return false;
}

// Le séjour touche-t-il les fêtes (Noël / jour de l'an) ? Vrai si l'une des nuits « pic »
// est passée sur place : réveillon de Noël (24/12) ou nuit de Noël (25/12), réveillon de la
// Saint-Sylvestre (31/12) ou nuit du jour de l'an (01/01). Sert à imposer un séjour minimum.
export function stayCoversHoliday(checkIn: string, checkOut: string): boolean {
  return (
    stayCoversNight(checkIn, checkOut, 12, 24) ||
    stayCoversNight(checkIn, checkOut, 12, 25) ||
    stayCoversNight(checkIn, checkOut, 12, 31) ||
    stayCoversNight(checkIn, checkOut, 1, 1)
  );
}

// Séjour minimum (nuits) imposé sur les fêtes de fin d'année (cf. règle métier client).
export const HOLIDAY_MIN_NIGHTS = 4;

export function productCategory(p: ShapedProduct): { key: string; label: string; order: number } {
  const hay = `${p.name} ${p.description}`;
  for (let i = 0; i < PRODUCT_CATEGORIES.length; i++) {
    if (PRODUCT_CATEGORIES[i].test.test(hay)) return { key: PRODUCT_CATEGORIES[i].key, label: t(PRODUCT_CATEGORIES[i].labelKey), order: i };
  }
  return { key: "other", label: t("prodCat.other"), order: 99 };
}

export function groupProducts(products: ShapedProduct[]): { key: string; label: string; items: ShapedProduct[] }[] {
  const map = new Map<string, { key: string; label: string; order: number; items: ShapedProduct[] }>();
  for (const p of products) {
    const c = productCategory(p);
    const g = map.get(c.key) ?? { ...c, items: [] };
    g.items.push(p);
    map.set(c.key, g);
  }
  return [...map.values()].sort((a, b) => a.order - b.order).map(({ key, label, items }) => ({ key, label, items }));
}

// ── Organisation des extras par hébergement (Restauration / Confort / Services) ──────────────
// ⭐ CONFIG À RÉORDONNER FACILEMENT : l'ordre d'affichage = l'ordre des sections PUIS des motifs
// ci-dessous → pour réordonner, il suffit de déplacer les lignes. Chaque motif (regex) repère un
// produit par son NOM Mews (le commentaire = produit visé). Un produit absent du catalogue est
// simplement ignoré ; un produit non prévu ici retombe sur le classement auto (en fin de liste).
const EXTRAS_LAYOUT: Record<string, { label: TKey; items: RegExp[] }[]> = {
  hotel: [
    { label: "prodCat.food", items: [
      /pension compl/i,            // Déjeuner de pension complète
      /flottant/i,                 // Supplément Petit déjeuner flottant en mer
      /plage/i,                    // Supplément Dîner sur la plage
    ] },
    { label: "prodCat.services", items: [
      /facilit/i,                  // Crédit boisson – Facilité (60 €)
      /libert/i,                   // Crédit boisson – Liberté (100 €)
    ] },
    { label: "prodCat.comfort", items: [
      /douce escale|romantique/i,  // Douce escale – Accueil romantique
      /champagne/i,                // Champagne Collet
      /anniversaire/i,             // Joyeux Séjour – Anniversaire (Enfant & Adulte)
    ] },
  ],
  creole: [
    { label: "prodCat.food", items: [
      /demi.?pension/i,            // Dîner de demi-pension
      /pension compl/i,            // Déjeuner de pension complète
      /flottant/i,                 // Supplément Petit déjeuner flottant en mer
      /plage/i,                    // Dîner sur la plage
    ] },
    { label: "prodCat.services", items: [
      /facilit/i,                  // Crédit boisson – Facilité (60 €)
      /libert/i,                   // Crédit boisson – Liberté (100 €)
    ] },
    { label: "prodCat.comfort", items: [
      /douce escale|romantique/i,  // Douce escale – Accueil romantique
      /champagne/i,                // Champagne Jacquart
      /anniversaire/i,             // Joyeux séjour – Anniversaire
    ] },
  ],
};

// Regroupe + ORDONNE les extras selon EXTRAS_LAYOUT de l'hébergement. Chaque motif prend TOUS les
// produits (encore libres) qui matchent, dans l'ordre du catalogue. Hébergement non listé (Villas)
// ou produits imprévus → repli sur le classement auto par mots-clés (groupProducts), en fin.
export function layoutProducts(
  products: ShapedProduct[],
  property: string | null | undefined,
): { key: string; label: string; items: ShapedProduct[] }[] {
  const layout = property ? EXTRAS_LAYOUT[property] : undefined;
  if (!layout) return groupProducts(products);
  const used = new Set<string>();
  const out: { key: string; label: string; items: ShapedProduct[] }[] = [];
  layout.forEach((sec, i) => {
    const items: ShapedProduct[] = [];
    for (const re of sec.items)
      for (const p of products) if (!used.has(p.id) && re.test(p.name)) { items.push(p); used.add(p.id); }
    if (items.length) out.push({ key: `${sec.label}-${i}`, label: t(sec.label), items });
  });
  const rest = products.filter((p) => !used.has(p.id));
  return rest.length ? [...out, ...groupProducts(rest)] : out;
}

// Libellé localisé (FR/EN) du mode de facturation d'un produit.
const CHARGING_LABELS: Record<string, { fr: string; en: string }> = {
  Once: { fr: "une fois", en: "one-time" },
  PerPerson: { fr: "par personne", en: "per person" },
  PerNight: { fr: "par nuit", en: "per night" },
  PerTimeUnit: { fr: "par nuit", en: "per night" },
  PerPersonPerNight: { fr: "par personne / nuit", en: "per person / night" },
  PerNightPerPerson: { fr: "par personne / nuit", en: "per person / night" },
  PerPersonPerTimeUnit: { fr: "par personne / nuit", en: "per person / night" },
};
export const chargingLabel = (mode: string) => CHARGING_LABELS[mode]?.[getLang()] ?? "";

// ── Extras à délai de vente (préparation requise) ────────────────────────────
// Certains extras ne peuvent plus être honorés passé un délai avant l'arrivée : on les
// RETIRE totalement du parcours (affichage + panier) à moins de X h de l'arrivée. L'arrivée
// est ancrée à MINUIT (heure hôtel) du jour de check-in — cf. toUtc() (choix métier client).
const UPSELL_LEAD_TIME_HOURS: { test: RegExp; hours: number }[] = [
  { test: /anniversaire/i, hours: 72 },            // Décorations anniversaire (Enfant & Adulte)
  { test: /douce escale|romantique/i, hours: 24 }, // Douce escale – Accueil romantique
];

// Heures restantes jusqu'à l'arrivée (minuit local hôtel du jour d'arrivée). null si date absente/invalide.
export function hoursUntilArrival(checkIn: string, now: number = Date.now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(checkIn)) return null;
  const arrivalMs = Date.parse(toUtc(checkIn)); // minuit local hôtel (UTC−4), cohérent avec la résa
  if (!Number.isFinite(arrivalMs)) return null;
  return (arrivalMs - now) / 3_600_000;
}

// Cet extra est-il encore proposable pour ces dates ? Faux UNIQUEMENT pour un produit à délai
// (anniv 72 h, accueil romantique 24 h) quand on est à moins de ce délai de l'arrivée (ou arrivée
// passée). Tout autre produit, ou une date absente, reste proposable (le choix des dates est en amont).
export function isUpsellWithinLeadTime(name: string, checkIn: string, now: number = Date.now()): boolean {
  const rule = UPSELL_LEAD_TIME_HOURS.find((r) => r.test.test(name));
  if (!rule) return true;
  const h = hoursUntilArrival(checkIn, now);
  if (h == null) return true;
  return h >= rule.hours;
}

// Produit « décoration anniversaire ENFANT » (hôtel : « Joyeux Séjour – Anniversaire Enfant »).
// → déclenche la saisie de l'âge + du sexe de l'enfant (transmis en note de réservation Mews).
// L'« Anniversaire Adulte » et l'« Anniversaire » générique de Culture Créole N'en relèvent pas.
export function isChildBirthdayProduct(name: string): boolean {
  return /anniversaire/i.test(name) && /enfant|child|kid/i.test(name);
}
