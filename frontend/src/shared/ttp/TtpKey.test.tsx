import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import report from "../../test/fixtures/api/ttp-report.json";
import { TtpKey } from "./TtpKey";
import { TtpStatusPill } from "./TtpStatusPill";
import { UserLine } from "./UserLine";

describe("TtpKey", () => {
  it("shows the report's key", () => {
    render(<TtpKey k={report.key} />);

    expect(screen.getByText(report.key)).toHaveClass("ttp-key");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens the report when it can", () => {
    const onClick = vi.fn();
    render(<TtpKey k={report.key} onClick={onClick} />);

    fireEvent.click(screen.getByRole("button", { name: report.key }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button")).toHaveAttribute("title", `Open ${report.key}`);
  });
});

describe("TtpStatusPill", () => {
  it.each([
    ["draft", "status-draft"],
    ["under_review", "status-under-review"],
    ["returned", "status-returned"],
    ["accepted", "status-accepted"],
    ["withdrawn", "status-merged"],
    ["recalled", "status-recalled"],
  ])("shows a %s report with its colour", (code, cls) => {
    render(<TtpStatusPill status={{ ...report.status_label, code }} />);

    expect(screen.getByText(report.status_label.label)).toHaveClass("status", cls);
  });
});

describe("UserLine", () => {
  it("shows who did something and when", () => {
    render(<UserLine name={report.created_by_name} at={report.created_at} />);

    expect(screen.getByText(report.created_by_name, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(`· ${new Date(report.created_at).toLocaleString()}`)).toBeInTheDocument();
  });

  it("shows only who when the time is unknown", () => {
    render(<UserLine name={report.created_by_name} at={null} />);

    expect(document.querySelector(".faint")).toBeNull();
  });

  it.each([null, undefined, ""])("shows nothing without a name (%j)", (name) => {
    const { container } = render(<UserLine name={name} at={report.created_at} />);

    expect(container).toBeEmptyDOMElement();
  });
});
