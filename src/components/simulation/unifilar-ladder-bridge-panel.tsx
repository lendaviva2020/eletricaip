// Ponte Unifilar → Ladder (modo Simulação) — mostra o que o gerador CANÔNICO
// (`lib/ladder/from-unifilar.ts`, o mesmo que mantém o editor Ladder
// sincronizado) faz com cada motor do unifilar: cadeia do ramal, método de
// partida, operandos e o estado das redes geradas.
//
// Antes este painel gerava um programa próprio (emergência em XIO — botoeira NA,
// fio rompido não parava) e "Aplicar" SUBSTITUÍA todas as redes do Ladder,
// apagando o programa do usuário. Agora usa a sincronização que preserva redes
// do usuário e as geradas que ele editou.
import { useMemo } from "react";
import { ArrowRight, ArrowsClockwise, Warning, CheckCircle } from "@phosphor-icons/react";
import { useDiagramStore } from "@/lib/diagram/store";
import { useEditorStore } from "@/lib/editor/store";
import { buildMotorFleet } from "@/lib/simulation/motor-fleet";
import {
  estopOperand,
  isUserEditedUnifilarRung,
  motorControlPlan,
  outputOperands,
  UF_RUNG_PREFIX,
} from "@/lib/ladder/from-unifilar";
import { useLadderUnifilarSync } from "@/lib/ladder/unifilar-sync-store";
import { syncLadderWithUnifilarNow } from "@/hooks/use-unifilar-ladder-sync";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type RungStatus = "generated" | "edited" | "user" | "missing";

const STATUS_LABEL: Record<RungStatus, string> = {
  generated: "Gerada do unifilar",
  edited: "Editada por você",
  user: "Programada por você",
  missing: "Sem rede",
};

const METHOD_LABEL: Record<string, string> = {
  DOL: "Partida direta",
  STAR_DELTA: "Estrela-triângulo",
  REVERSING: "Reversão",
  SOFT: "Soft-starter",
  VFD: "Inversor",
};

export function UnifilarLadderBridgePanel() {
  const doc = useDiagramStore((s) => s.doc);
  const rungs = useEditorStore((s) => s.rungs);
  const enabled = useLadderUnifilarSync((s) => s.enabled);
  const warnings = useLadderUnifilarSync((s) => s.warnings);

  const rows = useMemo(() => {
    const fleet = buildMotorFleet(doc);
    return fleet.map((m) => {
      const plan = motorControlPlan(doc, m);
      const coils = new Set(
        [plan.coil, plan.reversing?.KF, plan.reversing?.KR].filter((c): c is string => !!c),
      );
      const owning = rungs.filter((r) => outputOperands(r).some((o) => coils.has(o)));
      let status: RungStatus = "missing";
      if (owning.some((r) => !r.id.startsWith(UF_RUNG_PREFIX))) status = "user";
      else if (owning.some(isUserEditedUnifilarRung)) status = "edited";
      else if (owning.length > 0) status = "generated";
      return { m, plan, status, rungCount: owning.length };
    });
  }, [doc, rungs]);

  const estop = useMemo(() => estopOperand(doc), [doc]);

  return (
    <Card className="border-border/50" data-testid="sim-bridge-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Ponte Unifilar <ArrowRight className="h-4 w-4" /> Ladder
        </CardTitle>
        <CardDescription>
          Cada motor do unifilar vira redes no Ladder com os operandos do próprio desenho (contatos
          de proteção NF, 1 = íntegro). Redes suas e as geradas que você editou nunca são
          sobrescritas.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={cn(
              "rounded px-2 py-1 font-semibold",
              enabled ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
            )}
          >
            {enabled ? "Ladder acompanha o unifilar" : "Acompanhamento desligado"}
          </span>
          <span className="text-muted-foreground">
            Emergência: <span className="font-mono">{estop}</span>
          </span>
        </div>

        {rows.length === 0 ? (
          <p className="rounded border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
            Nenhum motor no unifilar. Desenhe um ramal (biblioteca → Kits de partida) e as redes de
            comando aparecem aqui.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-1 pr-2 font-medium">Motor</th>
                  <th className="py-1 pr-2 font-medium">Ramal</th>
                  <th className="py-1 pr-2 font-medium">Partida</th>
                  <th className="py-1 pr-2 font-medium">Bobina</th>
                  <th className="py-1 pr-2 font-medium">Proteções (NF)</th>
                  <th className="py-1 font-medium">Rede</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ m, plan, status }) => (
                  <tr key={m.config.id} className="border-t border-border/30 align-top">
                    <td className="py-1.5 pr-2 font-mono font-semibold">{plan.M}</td>
                    <td className="py-1.5 pr-2 font-mono">{plan.chainText || "—"}</td>
                    <td className="py-1.5 pr-2">{METHOD_LABEL[plan.method] ?? plan.method}</td>
                    <td className="py-1.5 pr-2 font-mono">
                      {plan.reversing
                        ? `${plan.reversing.KF} / ${plan.reversing.KR}`
                        : (plan.coil ?? "sem contator")}
                    </td>
                    <td className="py-1.5 pr-2 font-mono">
                      {[estop, ...plan.protections].join(", ")}
                    </td>
                    <td className="py-1.5">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                          status === "missing"
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : status === "generated"
                              ? "bg-success/15 text-success"
                              : "bg-primary/15 text-primary",
                        )}
                      >
                        {status === "missing" ? (
                          <Warning className="h-3 w-3" />
                        ) : (
                          <CheckCircle className="h-3 w-3" />
                        )}
                        {STATUS_LABEL[status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {warnings.length > 0 && (
          <ul className="space-y-1 text-xs text-amber-600 dark:text-amber-400">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-1.5">
                <Warning className="mt-0.5 h-3 w-3 shrink-0" />
                {w}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-10"
            onClick={() => syncLadderWithUnifilarNow()}
            disabled={rows.length === 0}
            data-testid="bridge-sync"
          >
            <ArrowsClockwise className="mr-2 h-4 w-4" /> Sincronizar agora
          </Button>
          <Button
            variant="outline"
            className="h-10"
            onClick={() => useEditorStore.getState().setActiveMode("ladder")}
          >
            Abrir no Ladder
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default UnifilarLadderBridgePanel;
