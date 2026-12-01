import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Input } from "@/components/ui/Input";

describe("components/ui/Input", () => {
  it("renders without label or icon and forwards ref and typing", async () => {
    const user = userEvent.setup();
    const ref = React.createRef<HTMLInputElement>();

    render(<Input ref={ref} placeholder="Digite algo" />);

    const input = screen.getByPlaceholderText("Digite algo");
    expect(input).toHaveClass("px-4");
    expect(input).not.toHaveClass("pl-10");
    expect(ref.current).toBe(input);

    await user.type(input, "IFPE");
    expect(input).toHaveValue("IFPE");
  });

  it("renders optional label, icon, id and custom className", () => {
    render(
      <Input
        id="busca-aluno"
        label="Buscar Aluno"
        icon={<span data-testid="input-icon">@</span>}
        className="bg-slate-50"
        placeholder="Matrícula"
      />
    );

    const input = screen.getByLabelText("Buscar Aluno");
    expect(input).toHaveAttribute("id", "busca-aluno");
    expect(input).toHaveClass("pl-10", "pr-4", "bg-slate-50");
    expect(screen.getByTestId("input-icon")).toBeInTheDocument();
  });
});
