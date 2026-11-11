import { lazy, Suspense, useState } from "react";
import { useBooking } from "../state/booking";
import { t } from "../i18n";
import { EMAIL_RE } from "../lib/format";
import { getLang } from "../lib/lang";
import { getUtms } from "../lib/utm";
import { api } from "../lib/api";
import { IconArrowRight, IconCheck, IconUsers } from "./icons";

// Code-split : libphonenumber-js (~38 Ko gzip) n'est chargé qu'à l'affichage du formulaire.
const PhoneInput = lazy(() => import("./PhoneInput").then((m) => ({ default: m.PhoneInput })));

// Formulaire « logement de groupe » (7 pers. et +) : affiché À LA PLACE des résultats quand
// aucun hébergement ni combo ne peut accueillir tout le groupe. Capture le lead (Supabase →
// dashboard) et déclenche l'e-mail équipe via n8n. Pré-rempli avec le contexte de recherche
// (dates + voyageurs déjà visibles dans l'en-tête des résultats « Modifier la recherche »).
export function GroupLeadForm() {
  const { checkIn, checkOut, adults, children, infants, guest, cartId, goTo } = useBooking();
  const [firstName, setFirstName] = useState(guest.firstName);
  const [lastName, setLastName] = useState(guest.lastName);
  const [email, setEmail] = useState(guest.email);
  const [phone, setPhone] = useState(guest.telephone);
  const [phoneValid, setPhoneValid] = useState(true);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);

  const guests = adults + children;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!firstName.trim()) errs.firstName = t("guest.err.firstName");
    if (!lastName.trim()) errs.lastName = t("guest.err.lastName");
    if (!EMAIL_RE.test(email.trim())) errs.email = t("guest.err.email");
    if (phone && !phoneValid) errs.phone = t("guest.err.telephone");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    // Best-effort : on affiche « envoyé » quoi qu'il arrive (pas d'échec visible à l'utilisateur).
    void api.groupLead({
      sessionId: cartId,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.trim(),
      phone: phone || null,
      checkIn: checkIn || null,
      checkOut: checkOut || null,
      adults,
      children,
      infants,
      message: message.trim() || null,
      lang: getLang(),
      utm: getUtms(),
      submittedAt: new Date().toISOString(),
    });
    setSent(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (sent) {
    return (
      <div className="mt-6 rounded-xl2 border border-ink/10 bg-white p-8 text-center shadow-card sm:p-10">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-turquoise/15 text-teal-deep">
          <IconCheck className="h-6 w-6" />
        </div>
        <p className="mt-4 font-display text-xl text-ink">{t("group.sentTitle")}</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-ink/60">{t("group.sentBody")}</p>
        <button type="button" onClick={() => goTo("dates")} className="btn-primary mt-6">
          {t("group.sentCta")}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-6 overflow-hidden rounded-xl2 border border-ink/10 bg-white shadow-card">
      <div className="flex items-center gap-3 bg-teal-deep/5 px-5 py-4 sm:px-6">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-deep/10 text-teal-deep">
          <IconUsers className="h-5 w-5" />
        </span>
        <div>
          <p className="font-display text-lg text-ink">{t("group.title")}</p>
          <p className="text-sm text-ink/60">{t("group.subtitle", { count: guests })}</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-5 p-5 sm:p-6" noValidate>
        <p className="text-sm leading-relaxed text-ink/70">{t("group.intro")}</p>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("guest.firstName")} error={errors.firstName} required>
            <input
              className="field-input"
              value={firstName}
              autoComplete="given-name"
              onChange={(e) => setFirstName(e.target.value)}
            />
          </Field>
          <Field label={t("guest.lastName")} error={errors.lastName} required>
            <input
              className="field-input"
              value={lastName}
              autoComplete="family-name"
              onChange={(e) => setLastName(e.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("guest.email")} error={errors.email} required>
            <input
              type="email"
              className="field-input"
              value={email}
              autoComplete="email"
              placeholder={t("guest.emailPlaceholder")}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label={t("guest.phone")} error={errors.phone}>
            <Suspense fallback={<div className="field-input animate-pulse text-ink/30">…</div>}>
              <PhoneInput
                value={phone}
                defaultCountry={guest.nationalityCode}
                onChange={(val, valid) => {
                  setPhone(val);
                  setPhoneValid(valid);
                }}
              />
            </Suspense>
          </Field>
        </div>

        <Field label={t("group.message")}>
          <textarea
            className="field-input min-h-[90px] resize-y"
            value={message}
            placeholder={t("group.messagePlaceholder")}
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>

        <div className="flex justify-end pt-1">
          <button type="submit" className="btn-primary">
            {t("group.submit")} <IconArrowRight className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="field-label">
        {label} {required && <span className="text-creole">*</span>}
      </label>
      {children}
      {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
