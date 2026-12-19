/**
 * Painel de propriedades do bloco selecionado no FB Electric Studio:
 * nome da instância, comentário, parâmetros (no tipo do parâmetro), pinos com
 * valor online e forçamento de saída DURANTE A SIMULAÇÃO (nunca em campo).
 */
import { useEffect, useState } from "react";
import { X } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { CompactNode, CompactProgramModel } from "@/lib/compact-studio/domain/types";
import {
  formatLiveValue,
  updateNodeProperties,
  type NodeLiveValues,
} from "@/lib/compact-studio/editor/fbd-editing";
import { getCompactStudioRegistry } from "@/lib/compact-studio/runtime/compact-blocks";

export interface FbdPropertiesPanelProps {
  readonly model: CompactProgramModel;
  readonly node: CompactNode;
  readonly live?: NodeLiveValues;
  readonly simulating: boolean;
  readonly forced: Readonly<Record<string, boolean | number>>;
  readonly onChangeModel: (next: CompactProgramModel, label: string) => void;
  readonly onForce: (nodeId: string, portName: string, value: boolean | null) => void;
  readonly onClose: () => void;
}

export function forceKey(nodeId: string, portName: string): string {
  return portName === "OUT" ? nodeId : `${nodeId}.${portName}`;
}

export function FbdPropertiesPanel(props: FbdPropertiesPanelProps) {
  const { node } = props;
  const [name, setName] = useState(node.instanceName);
  const [comment, setComment] = useState(node.comment ?? "");
  const [params, setParams] = useState<Record<string, string>>({});

  useEffect(() => {
    setName(node.instanceName);
    setComment(node.comment ?? "");
    setParams(Object.fromEntries(Object.entries(node.params).map(([k, v]) => [k, String(v)])));
  }, [node]);

  const description = getCompactStudioRegistry().get(node.blockType)?.description;

  const apply = (patch: Parameters<typeof updateNodeProperties>[2], label: string) => {
    const r = updateNodeProperties(props.model, node.id, patch);
    if (!r.ok) {
      toast.error(r.error);
      setName(node.instanceName);
      return;
    }
    if (r.model !== props.model) props.onChangeModel(r.model, label);
  };

  const paramEntries = Object.entries(node.params);

  return (
    <aside
      className="flex h-full min-h-0 flex-col border-border bg-card text-xs"
      data-testid="studio-properties-panel"
      aria-label="Propriedades do bloco"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <div className="truncate font-mono text-[10px] uppercase tracking-wide text-primary">
            {node.blockType}
          </div>
          {description && (
            <div className="line-clamp-2 text-[10px] text-muted-foreground">{description}</div>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={props.onClose}
          aria-label="Fechar propriedades"
          className="h-8 w-8 shrink-0 p-0"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground">
            Nome da instância
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 32))}
            onBlur={() =>
              name !== node.instanceName && apply({ instanceName: name }, "Renomear bloco")
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              e.stopPropagation();
            }}
            className="h-8 w-full rounded border border-border bg-input px-2 font-mono"
            data-testid="studio-prop-name"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase text-muted-foreground">
            Comentário
          </span>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value.slice(0, 500))}
            onBlur={() => comment !== (node.comment ?? "") && apply({ comment }, "Comentar bloco")}
            onKeyDown={(e) => e.stopPropagation()}
            rows={2}
            placeholder="Função deste bloco no programa"
            className="w-full resize-y rounded border border-border bg-input px-2 py-1"
            data-testid="studio-prop-comment"
          />
        </label>

        {paramEntries.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase text-muted-foreground">
              Parâmetros
            </div>
            {paramEntries.map(([key, value]) => (
              <label key={key} className="flex items-center gap-2">
                <span className="w-24 shrink-0 truncate font-mono" title={key}>
                  {key}
                </span>
                {typeof value === "boolean" ? (
                  <select
                    value={params[key] ?? String(value)}
                    onChange={(e) => {
                      setParams((p) => ({ ...p, [key]: e.target.value }));
                      apply({ params: { [key]: e.target.value } }, `Parâmetro ${key}`);
                    }}
                    className="h-8 flex-1 rounded border border-border bg-input px-1"
                  >
                    <option value="true">verdadeiro</option>
                    <option value="false">falso</option>
                  </select>
                ) : (
                  <input
                    value={params[key] ?? String(value)}
                    inputMode={typeof value === "number" ? "decimal" : "text"}
                    onChange={(e) => setParams((p) => ({ ...p, [key]: e.target.value }))}
                    onBlur={() => {
                      const raw = params[key];
                      if (raw !== undefined && raw !== String(value)) {
                        apply({ params: { [key]: raw } }, `Parâmetro ${key}`);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      e.stopPropagation();
                    }}
                    className="h-8 min-w-0 flex-1 rounded border border-border bg-input px-2 font-mono"
                    data-testid={`studio-prop-param-${key}`}
                  />
                )}
              </label>
            ))}
          </div>
        )}

        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase text-muted-foreground">
            Pinos {props.live ? "(valor online)" : ""}
          </div>
          {[...node.inputs, ...node.outputs].map((p) => {
            const v =
              p.direction === "input" ? props.live?.inputs[p.id] : props.live?.outputs[p.id];
            return (
              <div key={`${p.direction}-${p.id}`} className="flex items-center gap-2 font-mono">
                <span className="w-6 text-[10px] text-muted-foreground">
                  {p.direction === "input" ? "IN" : "OUT"}
                </span>
                <span className="flex-1 truncate">{p.name}</span>
                <span className="text-[10px] text-muted-foreground">{p.signalType}</span>
                <span
                  className={`min-w-8 rounded px-1 text-center text-[10px] ${
                    v === true ? "bg-emerald-500/20 text-emerald-400" : "bg-muted"
                  }`}
                >
                  {v === undefined ? "—" : formatLiveValue(v)}
                </span>
              </div>
            );
          })}
        </div>

        {node.outputs.some((o) => o.signalType === "BOOL") && (
          <div className="space-y-1.5 rounded border border-amber-500/40 bg-amber-500/5 p-2">
            <div className="text-[10px] font-semibold uppercase text-amber-500">
              Forçar saída (somente simulação)
            </div>
            {!props.simulating && (
              <p className="text-[10px] text-muted-foreground">
                Inicie a simulação para forçar. Nada é enviado a equipamento real.
              </p>
            )}
            {node.outputs
              .filter((o) => o.signalType === "BOOL")
              .map((o) => {
                const key = forceKey(node.id, o.name);
                const forced = props.forced[key];
                return (
                  <div key={o.id} className="flex flex-wrap items-center gap-1">
                    <span className="w-12 font-mono">{o.name}</span>
                    {[true, false].map((val) => (
                      <Button
                        key={String(val)}
                        type="button"
                        size="sm"
                        variant={forced === val ? "default" : "outline"}
                        disabled={!props.simulating}
                        onClick={() => props.onForce(node.id, o.name, val)}
                        className="h-8 px-2 text-[11px]"
                        data-testid={`studio-force-${o.name}-${val ? 1 : 0}`}
                      >
                        Forçar {val ? "1" : "0"}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={forced === undefined}
                      onClick={() => props.onForce(node.id, o.name, null)}
                      className="h-8 px-2 text-[11px]"
                    >
                      Liberar
                    </Button>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </aside>
  );
}
