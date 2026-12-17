// Campos do assistente "Novo prontuário / quadro": modelo (em branco ou
// exemplo), folha e carimbo, dados da rede. Estado controlado pelo pai.
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import {
  isUtilitySccInvalid,
  type BoardFormState,
  type BoardTemplate,
} from "@/lib/onboarding/new-board";

const inputClass =
  "mt-1 h-10 w-full rounded-md bg-input/60 border border-border px-3 text-sm outline-none focus:ring-2 focus:ring-ring";

const FORMATS: ReadonlyArray<BoardFormState["format"]> = ["A4", "A3", "A2", "A1"];
const EARTHING: ReadonlyArray<Exclude<BoardFormState["earthing"], "">> = [
  "TN-S",
  "TN-C",
  "TN-C-S",
  "TT",
  "IT",
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function NewBoardFields({
  value,
  onChange,
}: {
  value: BoardFormState;
  onChange: (next: BoardFormState) => void;
}) {
  const { t } = useI18n();
  const set = <K extends keyof BoardFormState>(key: K, v: BoardFormState[K]) =>
    onChange({ ...value, [key]: v });
  const text = (key: "company" | "site" | "drawingNumber" | "responsible" | "registration") => ({
    value: value[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(key, e.target.value),
    placeholder: t("pages.nbOptional"),
    className: inputClass,
  });
  const triOptions = (
    <>
      <option value="">{t("pages.nbUnknown")}</option>
      <option value="yes">{t("pages.nbYes")}</option>
      <option value="no">{t("pages.nbNo")}</option>
    </>
  );
  const sccInvalid = isUtilitySccInvalid(value.utilityScc);

  const templateCard = (tpl: BoardTemplate, title: string, hint: string) => (
    <button
      type="button"
      key={tpl}
      onClick={() => set("template", tpl)}
      aria-pressed={value.template === tpl}
      data-testid={`board-template-${tpl}`}
      className={`text-left rounded-md border p-3 transition-colors ${
        value.template === tpl
          ? "border-primary bg-primary/5"
          : "border-border hover:border-primary/50"
      }`}
    >
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>
    </button>
  );

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("pages.nbTemplate")}
        </legend>
        <div className="grid sm:grid-cols-2 gap-2">
          {templateCard("empty", t("pages.nbEmpty"), t("pages.nbEmptyHint"))}
          {templateCard("example", t("pages.nbExample"), t("pages.nbExampleHint"))}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("pages.nbSheet")}
        </legend>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t("pages.nbFormat")}>
            <select
              value={value.format}
              onChange={(e) => set("format", e.target.value as BoardFormState["format"])}
              className={inputClass}
              data-testid="board-format"
            >
              {FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("pages.nbCompany")}>
            <input {...text("company")} maxLength={120} data-testid="board-company" />
          </Field>
          <Field label={t("pages.nbSite")}>
            <input {...text("site")} maxLength={120} />
          </Field>
          <Field label={t("pages.nbDrawingNumber")}>
            <input {...text("drawingNumber")} maxLength={60} />
          </Field>
          <Field label={t("pages.nbResponsible")}>
            <input {...text("responsible")} maxLength={120} />
          </Field>
          <Field label={t("pages.nbRegistration")}>
            <input {...text("registration")} maxLength={60} />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("pages.nbNetwork")}
        </legend>
        <p className="text-[11px] text-muted-foreground">{t("pages.nbNetworkHint")}</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t("pages.nbEarthing")}>
            <select
              value={value.earthing}
              onChange={(e) => set("earthing", e.target.value as BoardFormState["earthing"])}
              className={inputClass}
              data-testid="board-earthing"
            >
              <option value="">{t("pages.nbUnknown")}</option>
              {EARTHING.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("pages.nbUtilityScc")}>
            <input
              value={value.utilityScc}
              onChange={(e) => set("utilityScc", e.target.value)}
              inputMode="decimal"
              placeholder={t("pages.nbOptional")}
              aria-invalid={sccInvalid}
              className={`${inputClass} ${sccInvalid ? "border-destructive" : ""}`}
            />
          </Field>
          <Field label={t("pages.nbOverhead")}>
            <select
              value={value.overhead}
              onChange={(e) => set("overhead", e.target.value as BoardFormState["overhead"])}
              className={inputClass}
            >
              {triOptions}
            </select>
          </Field>
          <Field label={t("pages.nbSpda")}>
            <select
              value={value.spda}
              onChange={(e) => set("spda", e.target.value as BoardFormState["spda"])}
              className={inputClass}
            >
              {triOptions}
            </select>
          </Field>
        </div>
      </fieldset>
    </div>
  );
}
