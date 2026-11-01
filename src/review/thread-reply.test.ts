import { expect, test } from "vitest";
import { classifyThreadReply } from "./thread-reply.ts";
test("classifies a fixed reply as resolved", () => { expect(classifyThreadReply("Fixed in the latest push")).toBe("resolved"); });
test("classifies a question", () => { expect(classifyThreadReply("Why this lock?")).toBe("question"); });
