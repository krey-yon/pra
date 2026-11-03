export function publishDescription(input: {
  titleRewrite: boolean;
  currentTitle: string;
  nextTitle: string | null;
  body: string;
}): { title: string; body: string } {
  if (input.titleRewrite && input.nextTitle !== null && input.nextTitle.length > 0) {
    return { title: input.nextTitle, body: input.body };
  }
  return { title: input.currentTitle, body: input.body };
}
