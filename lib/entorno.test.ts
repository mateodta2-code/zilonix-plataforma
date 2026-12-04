import { describe, expect, it } from "vitest";
import { esStaging } from "./entorno";

describe("esStaging", () => {
  it("true solo con RAILWAY_ENVIRONMENT_NAME=staging", () => {
    expect(esStaging({ RAILWAY_ENVIRONMENT_NAME: "staging" })).toBe(true);
    expect(esStaging({ RAILWAY_ENVIRONMENT_NAME: " Staging " })).toBe(true);
  });
  it("false en production, vacío o sin variable", () => {
    expect(esStaging({ RAILWAY_ENVIRONMENT_NAME: "production" })).toBe(false);
    expect(esStaging({ RAILWAY_ENVIRONMENT_NAME: "" })).toBe(false);
    expect(esStaging({})).toBe(false);
  });
});
