import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { makeMe, renderPage } from "../../test/render";
import { Avatar } from "./Avatar";

describe("Avatar", () => {
  it("shows a person's initials when they have no picture", () => {
    renderPage(<Avatar id="usr_a" name="Alice Hunter" />);
    expect(screen.getByTitle("Alice Hunter")).toHaveTextContent("AH");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows their picture instead, at the address of its version", () => {
    renderPage(<Avatar id="usr_a" name="Alice Hunter" />, { me: makeMe({ pictures: { usr_a: "a1b2c3" } }) });
    expect(screen.getByRole("img", { name: "Alice Hunter" })).toHaveAttribute(
      "src",
      "/v1/users/usr_a/picture?v=a1b2c3",
    );
    expect(screen.getByTitle("Alice Hunter")).not.toHaveTextContent("AH");
  });

  it("tells apart two people whose initials are the same, by their pictures", () => {
    renderPage(
      <>
        <Avatar id="usr_alice" name="Alice Hunter" />
        <Avatar id="usr_alex" name="Alex Hunter" />
      </>,
      { me: makeMe({ pictures: { usr_alice: "1111", usr_alex: "2222" } }) },
    );
    const alice = screen.getByRole("img", { name: "Alice Hunter" });
    const alex = screen.getByRole("img", { name: "Alex Hunter" });
    expect(alice.getAttribute("src")).not.toBe(alex.getAttribute("src"));
  });

  it("goes back to the initials when the picture can't be loaded", () => {
    renderPage(<Avatar id="usr_a" name="Alice Hunter" />, { me: makeMe({ pictures: { usr_a: "a1b2c3" } }) });
    fireEvent.error(screen.getByRole("img", { name: "Alice Hunter" }));
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTitle("Alice Hunter")).toHaveTextContent("AH");
  });

  it("shows the initials outside a signed-in page", () => {
    render(<Avatar id="usr_a" name="Alice Hunter" />);
    expect(screen.getByTitle("Alice Hunter")).toHaveTextContent("AH");
  });
});
