export type DescribeMode = "off" | "manual" | "auto";

export function queueDescriptionOnOpen(mode: DescribeMode): "queue" | "refuse" {
  if (mode === "off") {
    return "refuse";
  }
  if (mode === "auto") {
    return "queue";
  }
  return "refuse";
}

export function parseDescribeCommand(text: string): boolean {
  return /^\/describe\b/m.test(text);
}
