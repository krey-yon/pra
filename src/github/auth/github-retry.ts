export function isIdempotentRead(method: string): boolean {
  const normalized = method.toUpperCase();
  return normalized === "GET" || normalized === "HEAD" || normalized === "OPTIONS";
}

export async function retryIdempotentRead<T>(method: string, read: () => Promise<T>): Promise<T> {
  if (!isIdempotentRead(method)) {
    return read();
  }
  try {
    return await read();
  } catch {
    try {
      return await read();
    } catch {
      return read();
    }
  }
}
