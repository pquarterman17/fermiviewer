import { describe, expect, it } from "vitest";

import { beginProfileRequest } from "./profileRequest";

describe("beginProfileRequest", () => {
  it("only the newest request, from any caller, is current", () => {
    const select = beginProfileRequest();
    const refresh = beginProfileRequest();
    expect(select()).toBe(false);
    expect(refresh()).toBe(true);
    const next = beginProfileRequest();
    expect(refresh()).toBe(false);
    expect(next()).toBe(true);
  });
});
