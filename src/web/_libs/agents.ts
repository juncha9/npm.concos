import type { AgentSummary } from "../_defs/types";

/** A card that was taken down is an ended one on every screen, as on the terminal board. */
export function markEnded(agent: AgentSummary): AgentSummary {
    if(agent.left == true && agent.ended != true) {
        return { ...agent, ended: true };
    }
    return agent;
}
