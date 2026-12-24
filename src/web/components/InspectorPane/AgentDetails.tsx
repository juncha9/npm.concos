import { useState } from "react";
import { Button, Input, Label } from "@heroui/react";
import type { AgentDetail, MessageSummary } from "@/_defs/types";
import { contextPercent, formatAgo, formatTokens, projectName } from "@/_libs/format";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { HelpPopover, MessageKindTag } from "@/components/StatusTag/StatusTag";
import { CurrentWork } from "./CurrentWork";
import styles from "./InspectorPane.module.scss";
import { DangerRow, DetailCard, EntryItem, InfoRow } from "./InspectorParts";
import { RecentMessages } from "./RecentMessages";

const PENDING_LIMIT = 4;
const CHECKPOINT_LIMIT = 3;

export interface AgentDetailsProps {
    detail: AgentDetail;
    recentMessages: MessageSummary[];
    /** Resolves to false when it was not saved, so the form keeps what was typed. */
    onSaveAgentName: (agentId: string, name: string) => Promise<boolean>;
    onSaveAgentRole: (agentId: string, role: string) => Promise<boolean>;
    onRetireAgent: (agentId: string) => Promise<void>;
    onDeleteEndedAgent: (agentId: string) => Promise<void>;
    onSelectTask: (taskId: number) => void;
    onSelectMessage: (messageId: number) => void;
    onGotoMessages?: () => void;
}

/** Key it by agent. */
export function AgentDetails({
    detail,
    recentMessages,
    onSaveAgentName,
    onSaveAgentRole,
    onRetireAgent,
    onDeleteEndedAgent,
    onSelectTask,
    onSelectMessage,
    onGotoMessages,
}: AgentDetailsProps) {
    const { agent, pending, checkpoints } = detail;
    const [editing, setEditing] = useState(false);
    const [showAllPending, setShowAllPending] = useState(false);
    const [showAllCheckpoints, setShowAllCheckpoints] = useState(false);

    const folder = agent.current_directory || agent.working_directory || "";
    const shownPending = showAllPending ? pending : pending.slice(0, PENDING_LIMIT);
    const shownCheckpoints = showAllCheckpoints ? checkpoints : checkpoints.slice(0, CHECKPOINT_LIMIT);
    const ownMessages = recentMessages.filter((message) =>
        message.from_name === agent.name
        || message.to_agent_id === agent.agent_id
        || (message.recipients ?? []).some((recipient) => recipient.name === agent.name),
    );

    return (
        <>
            <div className={styles.identity}>
                <p>{agent.role || "역할을 아직 정하지 않았습니다."}</p>
                <span>{projectName(agent.workspace_path)} · {agent.client}</span>
            </div>

            <CurrentWork detail={detail} onSelectTask={onSelectTask} />

            {pending.length > 0 && (
                <DetailCard title="안 읽은 메시지" count={pending.length}>
                    {shownPending.map((item) => (
                        <button key={item.id} type="button" className={`${styles.static_item} ${styles.item_button}`} onClick={() => onSelectMessage(item.id)}>
                            <span className={styles.stream_head}>
                                <span className={styles.sender_pair}>
                                    <MessageKindTag kind={item.kind} />
                                    <span>{item.from_name}</span>
                                </span>
                                <span className="tabular">{formatAgo(item.created_at)}</span>
                            </span>
                            <span className={`${styles.pre_wrap} ${styles.preview}`}>{item.preview}</span>
                        </button>
                    ))}
                    {pending.length > PENDING_LIMIT && (
                        <Button variant="ghost" size="sm" className={styles.more} aria-expanded={showAllPending} onPress={() => setShowAllPending((value) => !value)}>
                            {showAllPending ? "접기" : `${pending.length - PENDING_LIMIT}개 더보기`}
                        </Button>
                    )}
                </DetailCard>
            )}

            {checkpoints.length > 0 && (
                <DetailCard title="진행 기록" help="progress">
                    {shownCheckpoints.map((checkpoint) => (
                        <EntryItem key={checkpoint.id} at={checkpoint.created_at} text={checkpoint.body} />
                    ))}
                    {checkpoints.length > CHECKPOINT_LIMIT && (
                        <Button variant="ghost" size="sm" className={styles.more} aria-expanded={showAllCheckpoints} onPress={() => setShowAllCheckpoints((value) => !value)}>
                            {showAllCheckpoints ? "접기" : `${checkpoints.length - CHECKPOINT_LIMIT}개 더보기`}
                        </Button>
                    )}
                </DetailCard>
            )}

            <RecentMessages
                title="주고받은 메시지"
                emptyText="최근에 주고받은 메시지가 없습니다."
                messages={ownMessages}
                onSelectMessage={onSelectMessage}
                onGotoMessages={onGotoMessages}
            />

            <DetailCard
                title="에이전트 정보"
                action={editing === false && (
                    <Button variant="ghost" size="sm" className={styles.end_link} onPress={() => setEditing(true)}>이름 · 역할 수정</Button>
                )}
            >
                {editing && (
                    <ProfileForm
                        name={agent.name}
                        role={agent.role ?? ""}
                        onSave={async (name, role) => {
                            const nameSaved = name === agent.name || await onSaveAgentName(agent.agent_id, name);
                            const roleSaved = role === (agent.role ?? "") || await onSaveAgentRole(agent.agent_id, role);
                            if(nameSaved && roleSaved) {
                                setEditing(false);
                            }
                        }}
                        onCancel={() => setEditing(false)}
                    />
                )}
                <dl className={styles.info_list}>
                    <InfoRow label="작업 폴더"><code>{folder || "-"}</code></InfoRow>
                    {agent.context != null && (
                        <InfoRow label={<>컨텍스트<HelpPopover topic="context" /></>}>
                            <span className="tabular">
                                {formatTokens(agent.context)} 토큰
                                {agent.context.window != null && ` (${contextPercent(agent.context)}%)`}
                            </span>
                        </InfoRow>
                    )}
                    <InfoRow label="ID"><code>{agent.agent_id}</code></InfoRow>
                </dl>
                {agent.ended ? (
                    <DangerRow title="종료 카드 삭제" description="끝난 에이전트를 목록에서 지웁니다.">
                        <ActionConfirmPopover
                            triggerLabel="삭제"
                            triggerVariant="danger-soft"
                            title="종료 카드 삭제"
                            description={`${agent.name} 종료 카드를 대기실 기록에서 삭제합니다.`}
                            confirmLabel="삭제"
                            danger
                            onConfirm={() => onDeleteEndedAgent(agent.agent_id)}
                        />
                    </DangerRow>
                ) : (
                    <DangerRow title="카드 내리기" description="목록에서 뺍니다. 실행 중인 세션은 꺼지지 않으며 다시 참여할 수 있습니다.">
                        <ActionConfirmPopover
                            triggerLabel="내리기"
                            triggerVariant="danger-soft"
                            title="에이전트 카드 내리기"
                            description={`${agent.name} 카드를 대기실에서 내립니다.`}
                            confirmLabel="내리기"
                            danger
                            onConfirm={() => onRetireAgent(agent.agent_id)}
                        />
                    </DangerRow>
                )}
            </DetailCard>
        </>
    );
}

function ProfileForm({ name, role, onSave, onCancel }: {
    name: string;
    role: string;
    onSave: (name: string, role: string) => Promise<void>;
    onCancel: () => void;
}) {
    const [nameDraft, setNameDraft] = useState(name);
    const [roleDraft, setRoleDraft] = useState(role);
    const [saving, setSaving] = useState(false);
    const nextName = nameDraft.trim();
    const nextRole = roleDraft.trim();
    const canSave = saving === false && nextName !== "" && (nextName !== name || nextRole !== role);

    return (
        <form
            className={styles.profile_form}
            onSubmit={async (e) => {
                e.preventDefault();
                if(canSave === false) {
                    return;
                }
                setSaving(true);
                await onSave(nextName, nextRole);
                setSaving(false);
            }}
        >
            <div className={styles.labeled_form}>
                <Label htmlFor="inspector-agent-name" className={styles.form_label}>이름</Label>
                <Input id="inspector-agent-name" autoFocus value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} />
            </div>
            <div className={styles.labeled_form}>
                <Label htmlFor="inspector-agent-role" className={styles.form_label}>역할</Label>
                <Input id="inspector-agent-role" value={roleDraft} onChange={(e) => setRoleDraft(e.target.value)} />
            </div>
            <div className={styles.end_row}>
                <Button variant="secondary" size="sm" onPress={onCancel}>취소</Button>
                <Button variant="primary" size="sm" type="submit" isDisabled={canSave === false}>저장</Button>
            </div>
        </form>
    );
}
