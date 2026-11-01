export type SymbolHit = {
  name: string;
  path: string;
};

const symbolPattern = /^(?:export )?(?:async )?(?:function|class|const) ([A-Za-z_][A-Za-z0-9_]*)/gm;

export function indexSymbols(files: readonly { path: string; text: string }[]): SymbolHit[] {
  const hits: SymbolHit[] = [];
  for (const file of files) {
    for (const match of file.text.matchAll(symbolPattern)) {
      const name = match[1];
      if (name !== undefined) {
        hits.push({ name, path: file.path });
      }
    }
  }
  return hits;
}
