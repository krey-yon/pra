export function pointAtPreviousReview(currentBody: string, previousUrl: string | null): string {
  if (previousUrl === null || previousUrl.length === 0) {
    return currentBody;
  }
  return `${currentBody}\n\nPrevious review: ${previousUrl}`;
}
