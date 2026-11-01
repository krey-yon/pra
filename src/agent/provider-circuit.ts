import { AppError } from "../errors/app-error.ts";

export type ProviderCircuit = {
  recordRateLimit: () => void;
  allow: () => void;
};

export function createProviderCircuit(): ProviderCircuit {
  let open = false;
  return {
    recordRateLimit: () => {
      open = true;
    },
    allow: () => {
      if (open) {
        throw new AppError("provider_circuit_open", "provider circuit open");
      }
    },
  };
}
