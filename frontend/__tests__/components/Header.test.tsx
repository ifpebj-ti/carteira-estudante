import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Header } from "@/components/layout/Header";

describe("components/layout/Header", () => {
  it("renders search input, notifications trigger and admin profile label", () => {
    render(<Header />);

    expect(
      screen.getByPlaceholderText("Buscar alunos ou carteiras...")
    ).toBeInTheDocument();
    expect(screen.getByRole("button")).toBeInTheDocument();
    expect(screen.getByText("Adm Central")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
  });
});
