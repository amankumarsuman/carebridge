import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppShell, Avatar, BarChart, Button, DataTable, TextField } from "./index";

describe("Button", () => {
  it("is disabled and busy while loading", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });
});

describe("TextField", () => {
  it("associates label and error with the input", () => {
    render(<TextField label="Email" error="Required" />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Required");
  });
});

describe("DataTable", () => {
  it("renders data labels used by the stacked mobile layout", () => {
    render(
      <DataTable
        caption="People"
        columns={[{ key: "n", header: "Name", render: (r: { n: string }) => r.n }]}
        rows={[{ n: "Ana" }]}
        rowKey={(r) => r.n}
      />,
    );
    expect(screen.getByRole("cell", { name: "Ana" })).toHaveAttribute("data-label", "Name");
  });
});

describe("misc", () => {
  it("builds avatar initials", () => {
    render(<Avatar name="Maya Okafor" />);
    expect(document.querySelector(".cb-avatar")?.textContent).toBe("MO");
  });

  it("describes charts for screen readers", () => {
    render(<BarChart summary="Visits rising" points={[{ label: "Jan", value: 3 }]} />);
    expect(screen.getByRole("img", { name: "Visits rising" })).toBeInTheDocument();
  });
});

describe("AppShell", () => {
  const labels = {
    skipToContent: "Skip",
    openMenu: "Open menu",
    closeMenu: "Close menu",
    mainNavigation: "Main",
  };

  it("toggles the mobile drawer and closes on Escape", async () => {
    const user = userEvent.setup();
    render(
      <AppShell brand="Brand" navigation={<a href="#x">Link</a>} topbar="Top" labels={labels}>
        Body
      </AppShell>,
    );
    const toggle = screen.getByRole("button", { name: "Open menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
  });

  it("closes the drawer when a navigation link is chosen", async () => {
    const user = userEvent.setup();
    render(
      <AppShell brand="Brand" navigation={<a href="#x">Link</a>} topbar="Top" labels={labels}>
        Body
      </AppShell>,
    );
    await user.click(screen.getByRole("button", { name: "Open menu" }));
    await user.click(screen.getByRole("link", { name: "Link" }));
    expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
  });
});
