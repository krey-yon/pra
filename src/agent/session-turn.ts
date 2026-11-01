import { AppError } from "../errors/app-error.ts";

export async function streamSessionTurn(
  session: { prompt: (input: string) => Promise<void> },
  text: string,
): Promise<void> {
  if (text.trim().length === 0) {
    throw new AppError("invalid_turn", "invalid turn");
  }
  await session.prompt(text);
}
