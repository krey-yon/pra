import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { createProviderCircuit } from "./provider-circuit.ts";

test("a rate limit opens the circuit", () => {
  const circuit = createProviderCircuit();
  circuit.allow();
  circuit.recordRateLimit();
  expect(() => {
    circuit.allow();
  }).toThrow(AppError);
});
