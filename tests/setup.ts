import { beforeEach, vi } from "vitest";
import { codex } from "../src/modules/hooks/adapters/codex";

// No test asks the Codex installed where it runs which hooks it trusts; a test that needs an answer stubs one.
beforeEach(() => {
    vi.spyOn(codex, "listHooks").mockResolvedValue(null);
});
