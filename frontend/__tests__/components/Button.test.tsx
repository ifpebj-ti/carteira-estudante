import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/Button";

describe("components/ui/Button", () => {
  it("renders default primary variant and forwards click events and ref", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const ref = React.createRef<HTMLButtonElement>();

    render(
      <Button ref={ref} onClick={onClick}>
        Confirmar
      </Button>
    );

    const button = screen.getByRole("button", { name: "Confirmar" });
    expect(button).toHaveClass("bg-primary-600");
    expect(button).not.toHaveClass("w-full");
    expect(ref.current).toBe(button);

    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("supports outline, ghost, fullWidth, custom className and native button props", () => {
    const { rerender } = render(
      <Button variant="outline" fullWidth className="custom-class" disabled>
        Cancelar
      </Button>
    );

    const outlineBtn = screen.getByRole("button", { name: "Cancelar" });
    expect(outlineBtn).toHaveClass(
      "border-slate-300",
      "w-full",
      "custom-class"
    );
    expect(outlineBtn).toBeDisabled();

    rerender(<Button variant="ghost">Fechar</Button>);
    const ghostBtn = screen.getByRole("button", { name: "Fechar" });
    expect(ghostBtn).toHaveClass("text-slate-600");
    expect(ghostBtn).not.toHaveClass("w-full");
  });
});
