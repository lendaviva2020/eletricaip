// Chrome compartilhado entre canvases (unifilar, plc, fbd, sim, alarmes,
// konva). Extraído de `unifilar-canvas.tsx` como parte do descomissionamento
// do shim Voltai (#WGL-07 · etapa 1) — sem dependência do `useVoltaiStore`.

export function FloatingLegend({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="absolute top-3 left-3 right-3 sm:right-auto sm:top-4 sm:left-4 z-10 glass rounded-md px-3 py-2 text-[11px] pointer-events-none">
      <div className="text-muted-foreground uppercase tracking-[0.18em] text-[9px] mb-1">
        {title}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-foreground/90">
        {items.map((item) => (
          <span key={item}>{item}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * Faixa de indicadores. `flow` (padrão): fica no fim do conteúdo rolável e gruda
 * no rodapé — antes era absoluta e cobria gráficos e tabelas ao rolar.
 * `overlay`: flutua sobre um canvas que ocupa toda a área (Konva).
 * A margem direita deixa livre o botão flutuante da IA.
 */
export function BottomStrip({
  items,
  variant = "flow",
}: {
  items: [string, string][];
  variant?: "flow" | "overlay";
}) {
  const position =
    variant === "overlay"
      ? "absolute bottom-3 left-3 right-16 sm:bottom-4 sm:left-4 sm:right-20"
      : "sticky bottom-3 mt-4 mr-14 sm:mr-16";
  return (
    <div
      className={`${position} z-10 glass rounded-md px-3 py-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] pointer-events-none`}
    >
      {items.map(([key, value]) => (
        <div key={key} className="flex items-center gap-2">
          <span className="text-muted-foreground uppercase tracking-wider text-[9px]">{key}</span>
          <span className="font-mono text-foreground">{value}</span>
        </div>
      ))}
    </div>
  );
}
