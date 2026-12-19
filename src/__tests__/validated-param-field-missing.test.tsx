// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ValidatedParamField } from "@/components/editor/property-fields/validated-param-field";
import type { ParamSpec } from "@/lib/diagram/param-specs";

const icc: ParamSpec = { key: "icc_kA", label: "Icc", type: "number", unit: "kA", defaultValue: 6 };
const curve: ParamSpec = {
  key: "curve",
  label: "Curva",
  type: "select",
  defaultValue: "C",
  options: [
    { value: "B", label: "B" },
    { value: "C", label: "C" },
  ],
};

describe("campo de parâmetro ausente", () => {
  it("não exibe o padrão da especificação como se fosse dado do equipamento", () => {
    const onCommit = vi.fn();
    render(<ValidatedParamField spec={icc} value={undefined} onCommit={onCommit} />);
    const input = screen.getByLabelText("Icc") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("não informado");
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(10);
  });

  it("select ausente mostra 'não informado' e mantém valor existente", () => {
    const { rerender } = render(
      <ValidatedParamField spec={curve} value={undefined} onCommit={() => {}} />,
    );
    expect((screen.getByLabelText("Curva") as HTMLSelectElement).value).toBe("");
    rerender(<ValidatedParamField spec={curve} value="B" onCommit={() => {}} />);
    expect((screen.getByLabelText("Curva") as HTMLSelectElement).value).toBe("B");
  });
});
