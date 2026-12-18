import { useState } from "react";
import { money, imgUrl } from "../lib/format";
import type { Combo, Occ } from "../lib/shaping";
import { qcMeal } from "../lib/quebec";
import { Photo } from "./Photo";
import { IconBed, IconCheck, IconUsers } from "./icons";
import { t } from "../i18n";

// Carte « combo 2 chambres » — proposée quand aucune chambre seule n'accueille le groupe.
// 2 chambres du MÊME hébergement, réparties automatiquement, 1 seul paiement. Le client bascule
// les DEUX chambres ensemble entre les paliers tarifaires communs (flexible / non remboursable…).
export function ComboCard({
  combo,
  imageBaseUrl,
  onChoose,
}: {
  combo: Combo;
  imageBaseUrl: string;
  onChoose: (combo: Combo) => void;
}) {
  const occCount = (o: Occ) => o.adults + o.children;
  const total = occCount(combo.a.occupancy) + occCount(combo.b.occupancy);

  const options = combo.rateOptions;
  const [idx, setIdx] = useState(0);
  const sel = options[idx] ?? null;
  // Prix par chambre + total selon le palier sélectionné (repli : tarif par défaut du combo).
  const priceA = sel ? sel.aRate.totalGross : combo.a.rate.totalGross;
  const priceB = sel ? sel.bRate.totalGross : combo.b.rate.totalGross;
  const grand = sel ? sel.totalGross : combo.totalGross;
  const rooms = [
    { cr: combo.a, price: priceA },
    { cr: combo.b, price: priceB },
  ];

  // On « résout » le palier choisi dans a/b/totalGross avant de remonter le combo (tout l'aval —
  // récap, réservation Mews — lit combo.a.rate / combo.b.rate).
  function choose() {
    const o = combo.rateOptions[idx];
    const resolved: Combo = o
      ? { ...combo, a: { ...combo.a, rate: o.aRate }, b: { ...combo.b, rate: o.bRate }, totalGross: o.totalGross }
      : combo;
    onChoose(resolved);
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-teal-deep/5 px-5 py-3">
        <span className="inline-flex items-center gap-1.5 font-semibold text-teal-deep">
          <IconUsers className="h-4 w-4" /> {t("combo.badge", { count: total })}
        </span>
        <span className="text-xs text-ink/55">{t("combo.note")}</span>
      </div>

      <div className="grid gap-px bg-ink/10 sm:grid-cols-2">
        {rooms.map(({ cr, price }, i) => (
          <div key={i} className="flex gap-3 bg-white p-4">
            <Photo
              src={imgUrl(imageBaseUrl, cr.room.imageIds[0], 200)}
              alt={cr.room.name}
              className="h-16 w-20 shrink-0 rounded-lg object-cover"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-teal-deep/60">
                {t("combo.roomLabel", { n: i + 1 })}
              </p>
              <p className="truncate font-medium text-ink">{cr.room.name}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink/55">
                <span className="inline-flex items-center gap-1">
                  <IconUsers className="h-3 w-3" /> {t("combo.roomOcc", { count: occCount(cr.occupancy) })}
                </span>
                <span className="inline-flex items-center gap-1">
                  <IconBed className="h-3 w-3" /> {t("combo.beds", { count: cr.room.capacity })}
                </span>
              </p>
              <p className="mt-1 text-sm font-semibold text-ink">{money(price)}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Sélecteur de palier tarifaire : bascule les 2 chambres ENSEMBLE (flex / non remb…). */}
      {options.length > 1 && (
        <div className="border-t border-ink/10 bg-white px-5 py-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-teal-deep/70">
            {t("combo.rateHeading")}
          </p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("combo.rateHeading")}>
            {options.map((o, i) => {
              const on = i === idx;
              return (
                <button
                  key={o.rateGroupId}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setIdx(i)}
                  className={`min-w-[8.5rem] flex-1 rounded-xl border px-3 py-2 text-left transition ${
                    on ? "border-turquoise bg-turquoise/10 shadow-card" : "border-ink/15 bg-white hover:border-ink/30"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">{qcMeal(o.name)}</span>
                    {on && <IconCheck className="h-4 w-4 shrink-0 text-turquoise" />}
                  </span>
                  <span className="mt-0.5 block font-display text-base text-teal-deep">{money(o.totalGross)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <p className="flex items-center gap-1.5 border-t border-ink/10 bg-white px-5 py-2.5 text-xs text-ink/55">
        <IconUsers className="h-3.5 w-3.5 shrink-0 text-teal-deep/60" /> {t("combo.adjacency")}
      </p>

      <div className="flex items-center justify-between gap-4 border-t border-ink/10 bg-cream/50 px-5 py-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-teal-deep/70">{t("combo.total")}</p>
          <p className="font-display text-xl text-teal-deep">{money(grand)}</p>
        </div>
        <button type="button" onClick={choose} className="btn-primary">
          {t("combo.choose")} <IconCheck className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
