import type { ComponentType, SVGProps } from "react";
import { includedMeals, roomBenefits, stayCoversNight } from "../lib/shaping";
import { qcMeal } from "../lib/quebec";
import { useBooking } from "../state/booking";
import type { ShapedRoom } from "../types/mews";
import { IconWave, IconLeaf, IconStairs, IconGroundFloor, IconCroissant, IconCloche, IconStar, IconPalm, IconSparkles, IconWheelchair } from "./icons";
import { t, type TKey } from "../i18n";

type IconC = ComponentType<SVGProps<SVGSVGElement>>;
type Tag = { key: string; label: string; Icon: IconC };

// Mapping clé → libellé (i18n) + picto SVG. Règle en dur côté roomBenefits (par nom) :
// Panorama→Vue exceptionnelle, Infini→Vue mer, Évasion→Vue jardin, Sérénité→Sans vis-à-vis,
// Harmonie→1er étage, Découverte→Plain-pied. Un picto DISTINCT par bénéfice.
const BENEFIT: Record<string, { key: TKey; Icon: IconC }> = {
  sea: { key: "benefit.sea", Icon: IconWave },
  exceptional: { key: "benefit.exceptional", Icon: IconStar },
  garden: { key: "benefit.garden", Icon: IconLeaf },
  quiet: { key: "benefit.quiet", Icon: IconPalm },
  floor: { key: "benefit.floor", Icon: IconStairs },
  ground: { key: "benefit.ground", Icon: IconGroundFloor },
  accessible: { key: "benefit.accessible", Icon: IconWheelchair },
};

export function benefitTags(room: ShapedRoom): Tag[] {
  return roomBenefits(room).map((b) => ({ key: b, label: t(BENEFIT[b].key), Icon: BENEFIT[b].Icon }));
}

// Repas inclus dans le tarif, selon l'hébergement (cf. shaping.includedMeals) :
// Hôtel Bambou = demi-pension (petit-déj + dîner), Culture Créole = petit-déjeuner.
const MEAL: Record<string, { key: TKey; Icon: IconC }> = {
  breakfast: { key: "roomCard.breakfastIncl", Icon: IconCroissant },
  dinner: { key: "roomCard.dinnerIncl", Icon: IconCloche },
};
export function mealTags(room: ShapedRoom): Tag[] {
  return includedMeals(room).map((m) => ({ key: m, label: qcMeal(t(MEAL[m].key)), Icon: MEAL[m].Icon }));
}

// Tag « Réveillon inclus » : les nuits de réveillon (24/12 Noël, 31/12 Saint-Sylvestre), le dîner
// de gala est compris dans le séjour (supplément automatique à l'Hôtel Bambou, dîner déjà inclus
// en Culture Créole). Affiché à côté des repas inclus dès que le séjour couvre une de ces nuits.
export function reveillonTags(checkIn: string, checkOut: string): Tag[] {
  const covers =
    stayCoversNight(checkIn, checkOut, 12, 24) || stayCoversNight(checkIn, checkOut, 12, 31);
  return covers ? [{ key: "reveillon", label: t("roomCard.reveillonIncl"), Icon: IconSparkles }] : [];
}

// Tags bénéfice en OVERLAY sur la photo (fond sombre translucide, lisibles sur l'image).
export function RoomBenefitsOverlay({ room }: { room: ShapedRoom }) {
  const tags = benefitTags(room);
  if (!tags.length) return null;
  return (
    <div className="pointer-events-none absolute right-2 top-2 flex flex-col items-end gap-1.5">
      {tags.map((tag) => (
        <span
          key={tag.key}
          className="inline-flex items-center gap-1 rounded-full bg-ink/65 px-2 py-1 text-[11px] font-semibold text-cream shadow-sm backdrop-blur"
        >
          <tag.Icon className="h-3.5 w-3.5" /> {tag.label}
        </span>
      ))}
    </div>
  );
}

// Bénéfices + repas repris dans le PANNEAU de détails (chips clairs).
export function RoomTagsPanel({ room }: { room: ShapedRoom }) {
  const { checkIn, checkOut } = useBooking();
  const tags = [...benefitTags(room), ...mealTags(room), ...reveillonTags(checkIn, checkOut)];
  if (!tags.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {tags.map((tag) => (
        <span
          key={tag.key}
          className="inline-flex items-center gap-1.5 rounded-full bg-turquoise/10 px-2.5 py-1 text-xs font-semibold text-teal-deep"
        >
          <tag.Icon className="h-3.5 w-3.5" /> {tag.label}
        </span>
      ))}
    </div>
  );
}
