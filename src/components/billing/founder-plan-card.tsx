/**
 * Cartão do administrador da plataforma para registrar um pagamento manual de
 * fundador (fase de pilotos — P1-5): escolhe a empresa, o plano, os meses e o
 * pagamento recebido. Tudo é conferido e auditado no servidor; este cartão só
 * coleta os dados e mostra os últimos registros.
 */
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleNotch, HandCoins, MagnifyingGlass } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  grantFounderPlan,
  listFounderGrants,
  searchTenantsForAdmin,
} from "@/lib/billing.functions";
import {
  FOUNDER_PAYMENT_METHODS,
  FOUNDER_PAYMENT_METHOD_LABEL,
  type FounderPaymentMethod,
  parseBRLToCents,
} from "@/lib/billing/founder-plan";
import { planCharge, SUBSCRIPTION_PLANS } from "@/lib/plans";

type PaidPlan = "basic" | "pro" | "premium";
interface TenantHit {
  id: string;
  name: string;
  plan: string;
  subscriptionStatus: string | null;
}

const selectClass =
  "h-8 rounded-lg border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring";

function formatBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function FounderPlanCard() {
  const searchFn = useServerFn(searchTenantsForAdmin);
  const grantFn = useServerFn(grantFounderPlan);
  const listFn = useServerFn(listFounderGrants);
  const qc = useQueryClient();

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<TenantHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [tenant, setTenant] = useState<TenantHit | null>(null);
  const [plan, setPlan] = useState<PaidPlan>("pro");
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<FounderPaymentMethod>("pix");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: grants } = useQuery({
    queryKey: ["founder-grants"],
    queryFn: () => listFn(),
  });

  const listPrice = planCharge(plan, "monthly", false) * months;
  const launchPrice = planCharge(plan, "monthly", true) * months;

  async function handleSearch() {
    if (query.trim().length < 2) {
      toast.error("Digite ao menos 2 letras do nome da empresa.");
      return;
    }
    setSearching(true);
    try {
      const res = await searchFn({ data: { query } });
      setHits(res);
      if (res.length === 0) toast.info("Nenhuma empresa encontrada.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSearching(false);
    }
  }

  async function handleGrant() {
    if (!tenant) return;
    const amountCents = method === "cortesia" ? 0 : parseBRLToCents(amount);
    if (amountCents === null) {
      toast.error("Valor inválido. Use, por exemplo, 244,30.");
      return;
    }
    const planName = SUBSCRIPTION_PLANS[plan].name;
    const summary =
      method === "cortesia"
        ? `cortesia de ${months} mês(es)`
        : `${formatBRL(amountCents)} via ${FOUNDER_PAYMENT_METHOD_LABEL[method]}`;
    if (!confirm(`Liberar ${planName} para "${tenant.name}" (${summary})? O registro é auditado.`))
      return;
    setSaving(true);
    try {
      const res = await grantFn({
        data: {
          tenantId: tenant.id,
          plan,
          months,
          amountCents,
          method,
          paymentReference: reference,
          note,
        },
      });
      toast.success(`Plano liberado até ${new Date(res.periodEnd).toLocaleDateString("pt-BR")}.`);
      setAmount("");
      setReference("");
      setNote("");
      setTenant({ ...tenant, plan: res.plan, subscriptionStatus: "active" });
      await qc.invalidateQueries({ queryKey: ["founder-grants"] });
      await qc.invalidateQueries({ queryKey: ["billing-overview"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-border bg-card/40 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <HandCoins className="h-4 w-4 text-primary" />
        <span className="text-xs font-semibold">Pagamento de fundador (cobrança manual)</span>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Registre um pagamento recebido fora do app (Pix, boleto, link) e libere o plano da empresa.
        Fica no log de auditoria com valor, forma e referência; o plano vence ao fim do período
        informado.
      </p>

      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void handleSearch()}
          placeholder="Nome da empresa"
          aria-label="Buscar empresa pelo nome"
          className="h-8 text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1 text-xs"
          onClick={() => void handleSearch()}
          disabled={searching}
        >
          {searching ? (
            <CircleNotch className="h-3 w-3 animate-spin" />
          ) : (
            <MagnifyingGlass className="h-3 w-3" />
          )}
          Buscar
        </Button>
      </div>

      {hits.length > 0 && (
        <ul className="max-h-40 overflow-auto rounded-lg border border-border text-xs">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => setTenant(h)}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-muted ${
                  tenant?.id === h.id ? "bg-muted font-semibold" : ""
                }`}
              >
                <span className="truncate">{h.name}</span>
                <span className="ml-2 shrink-0 text-muted-foreground">
                  {h.plan.toUpperCase()}
                  {h.subscriptionStatus ? ` · ${h.subscriptionStatus}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {tenant && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="text-xs">
            Empresa: <span className="font-semibold">{tenant.name}</span>{" "}
            <span className="text-muted-foreground">(plano atual {tenant.plan.toUpperCase()})</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              Plano
              <select
                className={selectClass}
                value={plan}
                onChange={(e) => setPlan(e.target.value as PaidPlan)}
              >
                {(["basic", "pro", "premium"] as const).map((p) => (
                  <option key={p} value={p}>
                    {SUBSCRIPTION_PLANS[p].name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              Meses pagos
              <select
                className={selectClass}
                value={months}
                onChange={(e) => setMonths(Number(e.target.value))}
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              Forma
              <select
                className={selectClass}
                value={method}
                onChange={(e) => setMethod(e.target.value as FounderPaymentMethod)}
              >
                {FOUNDER_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {FOUNDER_PAYMENT_METHOD_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              Valor recebido (R$)
              <Input
                value={method === "cortesia" ? "0" : amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={method === "cortesia"}
                inputMode="decimal"
                placeholder="244,30"
                className="h-8 text-xs"
              />
            </label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Referência de tabela para {months} mês(es): {formatBRL(Math.round(listPrice * 100))}{" "}
            cheio · {formatBRL(Math.round(launchPrice * 100))} no preço de lançamento.
          </p>
          <Input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            maxLength={120}
            placeholder="Referência do pagamento (id do Pix, nº do boleto, link)"
            aria-label="Referência do pagamento"
            className="h-8 text-xs"
          />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder="Observação (opcional)"
            aria-label="Observação"
            className="h-8 text-xs"
          />
          <Button
            size="sm"
            className="h-8 gap-1 text-xs"
            onClick={() => void handleGrant()}
            disabled={saving}
          >
            {saving && <CircleNotch className="h-3 w-3 animate-spin" />}
            Registrar pagamento e liberar plano
          </Button>
        </div>
      )}

      {grants && grants.length > 0 && (
        <div>
          <div className="mb-1 text-[11px] font-semibold text-muted-foreground">
            Últimos registros
          </div>
          <ul className="space-y-1 text-[11px]">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap gap-x-2 text-muted-foreground">
                <span>{new Date(g.createdAt).toLocaleDateString("pt-BR")}</span>
                <span className="font-medium text-foreground">
                  {g.target_tenant_name ?? g.target_tenant_id}
                </span>
                <span>{g.new_plan.toUpperCase()}</span>
                <span>{g.months} mês(es)</span>
                <span>{formatBRL(g.amount_cents)}</span>
                <span>{FOUNDER_PAYMENT_METHOD_LABEL[g.method]}</span>
                <span>até {new Date(g.period_end).toLocaleDateString("pt-BR")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
