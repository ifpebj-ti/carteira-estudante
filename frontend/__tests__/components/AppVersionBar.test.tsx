import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AppVersionBar,
  getAppVersion,
} from "@/components/layout/AppVersionBar";

describe("components/layout/AppVersionBar", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns trimmed NEXT_PUBLIC_APP_VERSION when defined", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "  v0.3.5  ");
    expect(getAppVersion()).toBe("v0.3.5");
  });

  it("falls back to dev when NEXT_PUBLIC_APP_VERSION is empty or whitespace", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "");
    expect(getAppVersion()).toBe("dev");

    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "   ");
    expect(getAppVersion()).toBe("dev");
  });

  it("renders version badge with default and custom className", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "v1.2.3");

    const { rerender } = render(<AppVersionBar />);
    const bar = screen.getByTestId("app-version-bar");
    expect(bar).toHaveAttribute("aria-label", "Versão da aplicação: v1.2.3");
    expect(screen.getByText("Versão")).toBeInTheDocument();
    expect(screen.getByText("v1.2.3")).toBeInTheDocument();

    rerender(<AppVersionBar className="mt-4" />);
    expect(screen.getByTestId("app-version-bar")).toHaveClass("mt-4");
  });
});
