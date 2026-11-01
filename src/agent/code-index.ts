export function codeIndexRetired(): true {
  return true;
}

export function searchAfterIndexRetirement(query: string): { engine: "workspace"; query: string } {
  return { engine: "workspace", query };
}
