export type FakePiSession = {
  prompts: string[];
  prompt: (input: string) => Promise<void>;
};

export function createFakePiSession(): FakePiSession {
  const prompts: string[] = [];
  return {
    prompts,
    prompt: (input) => {
      prompts.push(input);
      return Promise.resolve();
    },
  };
}
