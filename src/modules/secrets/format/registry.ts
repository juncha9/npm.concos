import type { FormatAdapter } from "./adapter";
import { credstoreAdapter } from "./credstore";
import { dotenvAdapter } from "./dotenv";
import { iniAdapter, npmrcAdapter, propertiesAdapter } from "./ini";
import { jsonAdapter } from "./json";
import { opaqueAdapter } from "./opaque";
import { yamlAdapter } from "./yaml";

/**
 * Every supported format, checked in order; the first adapter whose `matches` accepts a path owns it.
 * To add a format, import its adapter and add one line to this list.
 */
export const ADAPTERS: FormatAdapter[] = [
    dotenvAdapter,
    iniAdapter,
    npmrcAdapter,
    propertiesAdapter,
    credstoreAdapter,
    jsonAdapter,
    yamlAdapter,
    opaqueAdapter,
];

/** The adapter for a root-relative "/" path, or null when no format covers it. */
export function findAdapter(relativePath: string): FormatAdapter | null {
    return ADAPTERS.find((adapter) => adapter.matches(relativePath) == true) ?? null;
}
