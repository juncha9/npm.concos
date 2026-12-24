import { Icon } from "@iconify/react";
import { Button, ProgressBar, Spinner } from "@heroui/react";
import { AGENT_ISSUE_LABELS } from "@/_defs/labels";
import type { AgentSummary } from "@/_defs/types";
import { contextPercent, formatAgo, formatTokens, projectName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { AgentStatusTag, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./AgentsTable.module.scss";

interface AgentsTableProps {
    agents: AgentSummary[];
    loading: boolean;
    hasFilter: boolean;
    selectedAgentId: string | null;
    onSelectAgent: (agentId: string) => void;
    onResetFilters: () => void;
}

export function AgentsTable({
    agents,
    loading,
    hasFilter,
    selectedAgentId,
    onSelectAgent,
    onResetFilters,
}: AgentsTableProps) {
    useTick();

    if(loading) {
        return (
            <div className={styles.empty}>
                <div className={styles.empty_icon}><Spinner size="md" color="accent" /></div>
                <h2>에이전트 정보를 불러오는 중입니다</h2>
                <p>concos 서버에서 현재 상태를 읽고 있습니다.</p>
            </div>
        );
    }

    if(agents.length === 0) {
        return (
            <div className={styles.empty}>
                <div className={styles.empty_icon}><Icon icon={ICONS.agents} width={22} height={22} /></div>
                <h2>{hasFilter ? "조건에 맞는 에이전트가 없습니다" : "연결된 에이전트가 없습니다"}</h2>
                <p>
                    {hasFilter
                        ? "프로젝트나 상태 필터를 초기화하면 전체 에이전트를 볼 수 있습니다."
                        : "AI 세션이 concos에 연결되면 여기에 표시됩니다."}
                </p>
                {hasFilter && (
                    <Button variant="secondary" size="sm" onPress={onResetFilters}>
                        필터 초기화
                    </Button>
                )}
            </div>
        );
    }

    const projects = new Map<string, AgentSummary[]>();
    for(const agent of agents) {
        const name = projectName(agent.workspace_path);
        projects.set(name, [...(projects.get(name) ?? []), agent]);
    }
    const groups = [...projects].sort(([left], [right]) => left.localeCompare(right));

    return (
        <div className={styles.agents_table}>
            {groups.map(([project, members]) => {
                const blockedCount = members.filter((agent) => agent.blocker).length;
                const workingCount = members.filter((agent) => agent.status === "working" && !agent.blocker && !agent.ended).length;
                return (
                    <section key={project} aria-label={project} data-agent-group={project}>
                        <h2 className={styles.group_head}>
                            <Icon icon={ICONS.folder} width={14} height={14} />
                            <span className={styles.group_name}>{project}</span>
                            <span className={`${styles.group_count} tabular`}>{members.length}</span>
                            {workingCount > 0 && <StatusTag label={`작업 중 ${workingCount}`} tone="accent" />}
                            {blockedCount > 0 && <StatusTag label={`막힘 ${blockedCount}`} tone="danger" />}
                        </h2>
                        <div className={styles.cards}>
                            {members.map((agent) => (
                                <AgentCard
                                    key={agent.agent_id}
                                    agent={agent}
                                    selected={selectedAgentId === agent.agent_id}
                                    onSelectAgent={onSelectAgent}
                                />
                            ))}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

function AgentCard({ agent, selected, onSelectAgent }: { agent: AgentSummary; selected: boolean; onSelectAgent: (agentId: string) => void }) {
    const pendingText = (agent.pending_count ?? 0) > 0 ? ` · 안 읽은 메시지 ${agent.pending_count}` : "";
    const issues = agent.issues ?? [];
    const primaryNote = agent.task || agent.role || "진행 중인 작업 없음";
    const subNote = agent.blocker
        ? `막힘: ${agent.blocker}`
        : (agent.next_step || (agent.task && agent.role ? agent.role : ""));
    const pct = contextPercent(agent.context);

    return (
        <div
            className={`${styles.card} ${selected ? styles.selected : ""} ${agent.blocker ? styles.blocked : ""}`}
            data-agent-id={agent.agent_id}
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            onClick={() => onSelectAgent(agent.agent_id)}
            onKeyDown={(e) => {
                if(e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectAgent(agent.agent_id);
                }
            }}
        >
            <div className={styles.card_top}>
                <strong className={styles.name}>{agent.name}</strong>
                <AgentStatusTag agent={agent} />
            </div>
            <div className={`${styles.meta} tabular`}>
                <span className={styles.meta_text}>
                    {agent.client}{pendingText}
                    {issues.length > 0 && (
                        <span className={styles.issue}>
                            {" · "}{AGENT_ISSUE_LABELS[issues[0].kind] ?? issues[0].kind}
                            {issues.length > 1 ? ` 외 ${issues.length - 1}건` : ""}
                        </span>
                    )}
                </span>
                <span className={styles.ago}>{formatAgo(agent.updated_at)}</span>
            </div>

            <div className={styles.task}>
                <span className={styles.task_primary}>{primaryNote}</span>
                {subNote && (
                    <small className={agent.blocker ? styles.err_text : ""}>{subNote}</small>
                )}
            </div>

            {agent.context != null && (
                <div className={`${styles.ctx} tabular`}>
                    {agent.context.window != null && agent.context.window > 0 ? (
                        <>
                            <span className={styles.ctx_label}>컨텍스트 {formatTokens(agent.context)}</span>
                            <ProgressBar
                                value={pct}
                                minValue={0}
                                maxValue={100}
                                color={pct >= 75 ? "warning" : "accent"}
                                size="sm"
                                aria-label={`${agent.name} 컨텍스트 사용률`}
                                className={styles.ctx_progress}
                            >
                                <ProgressBar.Track className={styles.ctx_track}>
                                    <ProgressBar.Fill />
                                </ProgressBar.Track>
                            </ProgressBar>
                        </>
                    ) : (
                        <span className={styles.ctx_text}>컨텍스트 {formatTokens(agent.context)}</span>
                    )}
                </div>
            )}
        </div>
    );
}
