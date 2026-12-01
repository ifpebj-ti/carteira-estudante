import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Sidebar } from "@/components/layout/Sidebar";

describe("components/layout/Sidebar", () => {
  it("renders branding, navigation links and administrator footer", () => {
    render(<Sidebar />);

    expect(screen.getByText(/Carteira de/i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Dashboard/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Alunos/i })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Movimentações/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Relatórios/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configurações/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Adm. Geral")).toBeInTheDocument();
    expect(
      screen.getByText("admin@belojardim.ifpe.gov.br")
    ).toBeInTheDocument();
  });
});
