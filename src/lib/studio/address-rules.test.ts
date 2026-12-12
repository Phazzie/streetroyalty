import { describe, expect, it } from "vitest";
import { CA_PROVINCES, US_STATES, addressProblem, cleanPostal } from "./address-rules.ts";

const us = (stateCode: string, zip = "11201") => addressProblem({ countryCode: "US", stateCode, zip });
const ca = (stateCode: string, zip = "K1A 0B1") => addressProblem({ countryCode: "CA", stateCode, zip });

describe("US addresses", () => {
  it("takes every state, DC, the territories and the military codes", () => {
    expect(US_STATES).toHaveLength(59);
    for (const code of US_STATES) expect(us(code)).toBeNull();
    expect(us("ny")).toBeNull();
  });

  it("refuses a state code that isn't one", () => {
    expect(us("ZZ")).toBe("That's not a US state code. Use two letters, like NY.");
    expect(us("12")).toBe("That's not a US state code. Use two letters, like NY.");
  });

  it("takes a 5-digit ZIP or ZIP+4, nothing else", () => {
    expect(us("NY", "11201")).toBeNull();
    expect(us("NY", "11201-1234")).toBeNull();
    for (const zip of ["1120", "ABCDE", "112011", "11201-12"]) {
      expect(us("NY", zip)).toBe("A US ZIP is 5 digits, like 11201.");
    }
  });
});

describe("Canadian addresses", () => {
  it("takes every province and territory, and a postal code in any case", () => {
    expect(CA_PROVINCES).toHaveLength(13);
    for (const code of CA_PROVINCES) expect(ca(code)).toBeNull();
    expect(ca("ON", "k1a 0b1")).toBeNull();
    expect(ca("ON", "K1A0B1")).toBeNull();
  });

  it("refuses a province that isn't one and a postal code that doesn't look right", () => {
    expect(ca("ZZ")).toBe("That's not a Canadian province code. Use two letters, like ON.");
    expect(ca("ON", "11201")).toBe("A Canadian postal code looks like K1A 0B1.");
  });

  it("stores the postal code upper-cased, as typed", () => {
    expect(cleanPostal("CA", "k1a 0b1")).toBe("K1A 0B1");
    expect(cleanPostal("US", "11201")).toBe("11201");
  });
});

describe("everywhere else", () => {
  it("leaves the address to the printer's quote", () => {
    expect(addressProblem({ countryCode: "GB", stateCode: "", zip: "SW1A 1AA" })).toBeNull();
    expect(addressProblem({ countryCode: "DE", stateCode: "ZZ", zip: "10115" })).toBeNull();
  });

  it("leaves a missing state or postal code to the checks that ask for one", () => {
    expect(us("", "11201")).toBeNull();
    expect(us("NY", "")).toBeNull();
  });
});
