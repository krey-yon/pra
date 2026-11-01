import { getQuickJS } from "quickjs-emscripten";
import { AppError } from "../errors/app-error.ts";

export async function runCodeModeScript(source: string): Promise<unknown> {
  if (source.trim().length === 0) {
    throw new AppError("invalid_script", "invalid script");
  }
  const quickJs = await getQuickJS();
  const context = quickJs.newContext();
  try {
    const result = context.evalCode(source);
    if (result.error) {
      result.error.dispose();
      throw new AppError("code_mode_failed", "code mode failed");
    }
    const value = context.dump(result.value);
    result.value.dispose();
    return value;
  } finally {
    context.dispose();
  }
}
