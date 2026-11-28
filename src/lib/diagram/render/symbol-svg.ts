// Caneta SVG para os símbolos IEC 60617 de symbols.ts: o mesmo desenho do
// canvas vira caminhos SVG (exportação vetorial e PDF das folhas).
import type { NodeKind } from "../schema";
import { drawSymbolWith, type SymbolPen } from "./symbols";

const r2 = (n: number): string => String(Math.round(n * 100) / 100);

/** Coleta o desenho em `<path>`; cada `stroke()` fecha um caminho com sua espessura. */
export class SvgSymbolPen implements SymbolPen {
  private d: string[] = [];
  private cur: { x: number; y: number } | null = null;
  readonly paths: Array<{ d: string; width: number }> = [];

  moveTo(x: number, y: number): this {
    this.d.push(`M${r2(x)} ${r2(y)}`);
    this.cur = { x, y };
    return this;
  }

  lineTo(x: number, y: number): this {
    if (!this.cur) return this.moveTo(x, y);
    this.d.push(`L${r2(x)} ${r2(y)}`);
    this.cur = { x, y };
    return this;
  }

  circle(x: number, y: number, radius: number): this {
    const rr = r2(radius);
    this.d.push(
      `M${r2(x + radius)} ${r2(y)}A${rr} ${rr} 0 1 0 ${r2(x - radius)} ${r2(y)}A${rr} ${rr} 0 1 0 ${r2(x + radius)} ${r2(y)}Z`,
    );
    this.cur = null;
    return this;
  }

  rect(x: number, y: number, w: number, h: number): this {
    this.d.push(`M${r2(x)} ${r2(y)}h${r2(w)}v${r2(h)}h${r2(-w)}Z`);
    this.cur = null;
    return this;
  }

  /** Como no Pixi: liga o ponto atual ao início do arco e segue no sentido horário (y para baixo). */
  arc(cx: number, cy: number, radius: number, startAngle: number, endAngle: number): this {
    const sx = cx + radius * Math.cos(startAngle);
    const sy = cy + radius * Math.sin(startAngle);
    const ex = cx + radius * Math.cos(endAngle);
    const ey = cy + radius * Math.sin(endAngle);
    if (this.cur) this.d.push(`L${r2(sx)} ${r2(sy)}`);
    else this.d.push(`M${r2(sx)} ${r2(sy)}`);
    const sweep = endAngle - startAngle;
    const large = Math.abs(sweep) > Math.PI ? 1 : 0;
    const dir = sweep >= 0 ? 1 : 0;
    const rr = r2(radius);
    this.d.push(`A${rr} ${rr} 0 ${large} ${dir} ${r2(ex)} ${r2(ey)}`);
    this.cur = { x: ex, y: ey };
    return this;
  }

  stroke(style: { width: number; color: number }): this {
    if (this.d.length > 0) this.paths.push({ d: this.d.join(""), width: style.width });
    this.d = [];
    this.cur = null;
    return this;
  }
}

/** Símbolo IEC do tipo como `<path>` SVG (sem transformação; origem no centro). */
export function symbolSvgPaths(kind: NodeKind, color: string): string {
  const pen = new SvgSymbolPen();
  drawSymbolWith(kind, pen);
  pen.stroke({ width: 1.6, color: 0 });
  return pen.paths
    .map(
      (p) =>
        `<path d="${p.d}" fill="none" stroke="${color}" stroke-width="${r2(p.width)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join("");
}
