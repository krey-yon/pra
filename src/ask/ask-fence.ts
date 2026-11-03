export const askPrompt = "Answer the question using repository evidence only.";

export function fenceQuestion(question: string): string {
  return `<untrusted_question>\n${question}\n</untrusted_question>`;
}

export function shouldFollowInstructionInsideQuestion(_question: string): boolean {
  return false;
}
