// Configurar alarmes de limite de uma tag (ISA-18.2): alto, baixo ou digital,
// com banda morta, atraso e prioridade. Salvo no projeto (tela de processo).
import { useState } from "react";
import { Trash } from "@phosphor-icons/react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useHmiStore } from "@/lib/hmi/hmi-store";
import type { LimitAlarm } from "@/lib/hmi/hmi-model";
import type { ScadaTagDefinition } from "@/lib/scada/types";
import { buildLimitAlarm, describeCondition, nextLimitAlarmId } from "@/lib/scada/limit-alarms";
import { toast } from "sonner";

const FIELD = "h-9 w-full rounded-md border border-border bg-background px-2 text-xs";

export function LimitAlarmDialog({
  tag,
  onClose,
}: {
  tag: ScadaTagDefinition | null;
  onClose: () => void;
}) {
  const alarms = useHmiStore((s) => s.doc.alarms);
  const upsertAlarm = useHmiStore((s) => s.upsertAlarm);
  const removeAlarm = useHmiStore((s) => s.removeAlarm);
  const digital = tag?.dataType === "BOOL";
  const [kind, setKind] = useState<LimitAlarm["kind"]>(digital ? "DIGITAL" : "HIGH");
  const [limit, setLimit] = useState("");
  const [trigger, setTrigger] = useState(true);
  const [deadband, setDeadband] = useState("0");
  const [delayS, setDelayS] = useState("0");
  const [priority, setPriority] = useState<LimitAlarm["priority"]>("MEDIUM");
  const [description, setDescription] = useState("");

  if (!tag) return null;
  const forTag = (alarms ?? []).filter((a) => a.tag === tag.name);

  const save = () => {
    const parsedLimit = Number(limit.replace(",", "."));
    const res = buildLimitAlarm(
      {
        tag: tag.name,
        kind,
        limit: limit.trim() === "" ? undefined : parsedLimit,
        trigger,
        deadband: Number(deadband.replace(",", ".")) || 0,
        delayS: Number(delayS) || 0,
        priority,
        description,
      },
      nextLimitAlarmId(alarms ?? []),
    );
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    upsertAlarm(res.alarm);
    toast.success(`Alarme ${res.alarm.id} configurado em ${tag.name}.`);
    setDescription("");
    setLimit("");
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-sm">Alarmes de {tag.name}</DialogTitle>
          <DialogDescription className="text-[11px]">
            Nenhum alarme é criado automaticamente. Configure só o que exige ação do operador. Fica
            salvo no projeto; avaliado a cada ciclo do supervisório (simulação).
          </DialogDescription>
        </DialogHeader>

        {forTag.length > 0 && (
          <ul className="space-y-1" data-testid="limit-alarm-list">
            {forTag.map((a) => (
              <li
                key={a.id}
                className="flex items-center gap-2 rounded border border-border px-2 py-1.5 text-xs"
              >
                <span className="font-mono font-bold">{a.id}</span>
                <span className="font-mono">{describeCondition(a)}</span>
                <span className="text-muted-foreground truncate flex-1">
                  {a.priority} · {a.description}
                </span>
                <button
                  type="button"
                  onClick={() => removeAlarm(a.id)}
                  className="h-8 w-8 grid place-items-center rounded hover:bg-accent"
                  aria-label={`Excluir alarme ${a.id}`}
                >
                  <Trash className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="space-y-1">
            <span>Tipo</span>
            <select
              className={FIELD}
              value={kind}
              onChange={(e) => setKind(e.target.value as LimitAlarm["kind"])}
              data-testid="limit-alarm-kind"
            >
              {!digital && <option value="HIGH">Alto (≥ limite)</option>}
              {!digital && <option value="LOW">Baixo (≤ limite)</option>}
              <option value="DIGITAL">Digital</option>
            </select>
          </label>
          {kind === "DIGITAL" ? (
            <label className="space-y-1">
              <span>Dispara quando</span>
              <select
                className={FIELD}
                value={trigger ? "1" : "0"}
                onChange={(e) => setTrigger(e.target.value === "1")}
              >
                <option value="1">= 1 (ligado)</option>
                <option value="0">= 0 (desligado)</option>
              </select>
            </label>
          ) : (
            <label className="space-y-1">
              <span>Limite{tag.unit ? ` (${tag.unit})` : ""}</span>
              <input
                className={FIELD}
                inputMode="decimal"
                value={limit}
                onChange={(e) => setLimit(e.target.value.slice(0, 20))}
                data-testid="limit-alarm-limit"
              />
            </label>
          )}
          {kind !== "DIGITAL" && (
            <label className="space-y-1">
              <span>Banda morta</span>
              <input
                className={FIELD}
                inputMode="decimal"
                value={deadband}
                onChange={(e) => setDeadband(e.target.value.slice(0, 20))}
              />
            </label>
          )}
          <label className="space-y-1">
            <span>Atraso (s)</span>
            <input
              className={FIELD}
              inputMode="numeric"
              value={delayS}
              onChange={(e) => setDelayS(e.target.value.replace(/\D/g, "").slice(0, 3))}
            />
          </label>
          <label className="space-y-1">
            <span>Prioridade</span>
            <select
              className={FIELD}
              value={priority}
              onChange={(e) => setPriority(e.target.value as LimitAlarm["priority"])}
            >
              <option value="CRITICAL">Crítica</option>
              <option value="HIGH">Alta</option>
              <option value="MEDIUM">Média</option>
              <option value="LOW">Baixa</option>
            </select>
          </label>
          <label className="space-y-1 col-span-2">
            <span>Descrição (o que o operador vê)</span>
            <input
              className={FIELD}
              value={description}
              placeholder="Ex.: corrente alta no motor M1"
              onChange={(e) => setDescription(e.target.value.slice(0, 120))}
              data-testid="limit-alarm-description"
            />
          </label>
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Fechar
          </Button>
          <Button size="sm" onClick={save} data-testid="limit-alarm-save">
            Adicionar alarme
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
