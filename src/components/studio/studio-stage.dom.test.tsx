import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StitchTip } from "./studio-stage.tsx";

const TIP = "Stitched: bold shapes and up to 6 thread colours work best. Fine lines and photos don't.";

describe("the line under a stitched spot", () => {
  it("shows under a stitched spot only", () => {
    const { rerender, container } = render(<StitchTip spot={{ placement: "embroidery_chest_left", technique: "embroidery" }} />);
    expect(screen.getByText(TIP)).toBeTruthy();
    rerender(<StitchTip spot={{ placement: "embroidery_front", technique: "embroidery" }} />);
    expect(screen.getByText(TIP)).toBeTruthy();
    rerender(<StitchTip spot={{ placement: "front", technique: "dtg" }} />);
    expect(container.textContent).toBe("");
    rerender(<StitchTip />);
    expect(container.textContent).toBe("");
  });
});
