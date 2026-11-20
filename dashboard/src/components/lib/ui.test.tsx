import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Empty, ErrorBox, Modal } from "./ui";

describe("shared UI states", () => {
  it("renders error, empty and modal states", () => {
    const onClose = vi.fn();
    render(<><ErrorBox message="Boom" /><Empty>Nothing here</Empty><Modal title="Add" onClose={onClose}>body</Modal></>);
    expect(screen.getByRole("alert")).toHaveTextContent("Boom");
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close"));
    expect(onClose).toHaveBeenCalled();
  });

  it("renders nothing when there is no error", () => {
    const { container } = render(<ErrorBox message={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
