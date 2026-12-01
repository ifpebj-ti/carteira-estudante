import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DigitalWalletPage from "@/app/mobile/carteira/page";

vi.mock("qrcode.react", () => ({
  QRCodeSVG: ({ value, size }: { value: string; size?: number }) => (
    <svg data-testid="wallet-qr" data-value={value} data-size={size} />
  ),
}));

describe("app/mobile/carteira/page", () => {
  it("renders static digital wallet card, QR code and download action", () => {
    render(<DigitalWalletPage />);

    expect(screen.getByText("Minha Carteira")).toBeInTheDocument();
    expect(screen.getByText("João da Silva")).toBeInTheDocument();
    expect(screen.getByText("2023102457")).toBeInTheDocument();
    expect(screen.getByText("Engenharia de Computação")).toBeInTheDocument();
    expect(screen.getByAltText("Foto do aluno")).toBeInTheDocument();
    expect(screen.getByTestId("wallet-qr")).toHaveAttribute(
      "data-value",
      "joao-silva-2023102457-hash-dinamico"
    );
    expect(screen.getByText("Carteira válida")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /baixar carteira \(pdf\)/i })
    ).toBeInTheDocument();
  });
});
