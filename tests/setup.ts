import { beforeEach, vi } from "vitest";
import { codex } from "../src/modules/hooks/adapters/codex";

// A test that forgets to stub the browser opens no page on the screen of whoever runs it.
vi.mock("../src/modules/secrets/prompt/browser", () => ({ openInDefaultBrowser: async () => false }));

// No test asks the Codex installed where it runs which hooks it trusts; a test that needs an answer stubs one.
beforeEach(() => {
    vi.spyOn(codex, "listHooks").mockResolvedValue(null);
});
