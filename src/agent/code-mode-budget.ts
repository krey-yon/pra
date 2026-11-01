import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import { AppError } from "../errors/app-error.ts";

export async function runBoundedCodeModeScript(source: string, budgetMs: number): Promise<unknown> {
  if (!Number.isInteger(budgetMs) || budgetMs < 1) {
    throw new AppError("invalid_script_budget", "invalid script budget");
  }
  const quickJs = await getQuickJS();
  const runtime = quickJs.newRuntime();
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + budgetMs));
  const context = runtime.newContext();
  try {
    const result = context.evalCode(source);
    if (result.error) {
      result.error.dispose();
      throw new AppError("code_mode_budget", "code mode budget");
    }
    const value = context.dump(result.value);
    result.value.dispose();
    return value;
  } finally {
    context.dispose();
    runtime.dispose();
  }
}
