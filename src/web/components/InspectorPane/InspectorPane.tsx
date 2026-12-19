import { useEffect, useState } from "react";
import { Button, Input, TextArea } from "@heroui/react";
import type { AgentDetail, InspectorMode, MessageSummary, TaskDetail, TaskStatus } from "@/_defs/types";
import { formatAgo, formatTokens, projectName } from "@/_libs/format";
import { AgentStatusTag, MessageKindTag, TaskStatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./InspectorPane.module.scss";

interface InspectorPaneProps {
    mode: InspectorMode;
    agentDetail: AgentDetail | null;
    taskDetail: TaskDetail | null;
    messageDetail: MessageSummary | null;
    recentMessages: MessageSummary[];
    onSaveAgentName: (agentId: string, name: string) => Promise<void>;
    onSaveAgentRole: (agentId: string, role: string) => Promise<void>;
    onSendDirectMessage: (agentId: string, text: string) => Promise<void>;
    onRetireAgent: (agentId: string) => void;
    onDeleteEndedAgent: (agentId: string) => void;
    onMoveTaskStatus: (task: TaskDetail, nextStatus: TaskStatus) => void;
    onDeleteTask: (taskId: number) => void;
    onSelectMessage: (messageId: number) => void;
    onReplyMessage: (messageId: number, fromName: string) => void;
    onDeleteMessage: (messageId: number) => void;
    onGotoMessages: () => void;
}

export function InspectorPane({
    mode,
    agentDetail,
    taskDetail,
    messageDetail,
    recentMessages,
    onSaveAgentName,
    onSaveAgentRole,
    onSendDirectMessage,
    onRetireAgent,
    onDeleteEndedAgent,
    onMoveTaskStatus,
    onDeleteTask,
    onSelectMessage,
    onReplyMessage,
    onDeleteMessage,
    onGotoMessages,
}: InspectorPaneProps) {
    const [nameDraft, setNameDraft] = useState("");
    const [roleDraft, setRoleDraft] = useState("");
    const [msgDraft, setMsgDraft] = useState("");

    const currentAgentId = agentDetail?.agent.agent_id ?? null;
    const currentAgentName = agentDetail?.agent.name ?? "";
    const currentAgentRole = agentDetail?.agent.role ?? "";

    useEffect(() => {
        setNameDraft(currentAgentName);
        setRoleDraft(currentAgentRole);
    }, [currentAgentId, currentAgentName, currentAgentRole]);

    const streamCard = (
        <div className={styles.card}>
            <div className={styles.card_top}>
                <h4>최근 메시지 스트림</h4>
                <Button variant="ghost" size="sm" onPress={onGotoMessages}>전체 보기</Button>
            </div>
            {recentMessages.length === 0 ? (
                <small className={styles.muted}>최근 메시지가 없습니다.</small>
            ) : (
                recentMessages.slice(0, 6).map((msg) => {
                    const preview = msg.text.length > 110 ? `${msg.text.slice(0, 110)}...` : msg.text;
                    return (
                        <div
                            key={msg.id}
                            className={styles.stream_item}
                            role="button"
                            tabIndex={0}
                            onClick={() => onSelectMessage(msg.id)}
                            onKeyDown={(e) => {
                                if(e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onSelectMessage(msg.id);
                                }
                            }}
                        >
                            <div className={styles.stream_head}>
                                <span><strong>{msg.from_name}</strong> -&gt; {msg.to_name || "전체"}</span>
                                <span className="tabular">{formatAgo(msg.at)}</span>
                            </div>
                            <p className={styles.pre_wrap}>{preview}</p>
                        </div>
                    );
                })
            )}
        </div>
    );

    if(mode === "agent" && agentDetail != null) {
        const { agent, pending, checkpoints } = agentDetail;
        const folder = agent.current_directory || agent.working_directory || "";

        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong>{agent.name}</strong>
                    <AgentStatusTag agent={agent} />
                </div>

                <div className={styles.body}>
                    <div className={styles.card}>
                        <h4>세션 요약</h4>
                        <div className={styles.chip_row}>
                            <span className={styles.chip}>{agent.client}</span>
                            <span className={styles.chip}>{projectName(agent.workspace_path)}</span>
                            <span className={`${styles.chip} tabular`}>ctx {formatTokens(agent.context)}</span>
                        </div>
                        <small className={`${styles.mono_small} mono`}>{agent.agent_id}</small>

                        {agent.blocker && (
                            <div className={styles.blocker_box}>
                                <strong>막힘 ({formatAgo(agent.blocker_since)})</strong> {agent.blocker}
                            </div>
                        )}

                        <dl className={styles.kv_dl}>
                            <div>
                                <dt>현재 작업</dt>
                                <dd>{agent.task || "없음"}</dd>
                            </div>
                            {agent.next_step && (
                                <div>
                                    <dt>다음 단계</dt>
                                    <dd>{agent.next_step}</dd>
                                </div>
                            )}
                            {folder && (
                                <div>
                                    <dt>폴더</dt>
                                    <dd><code>{folder}</code></dd>
                                </div>
                            )}
                        </dl>

                        <form
                            className={styles.inline_form}
                            onSubmit={(e) => {
                                e.preventDefault();
                                void onSaveAgentName(agent.agent_id, nameDraft.trim());
                            }}
                        >
                            <Input
                                value={nameDraft}
                                onChange={(e) => setNameDraft(e.target.value)}
                                placeholder="이름"
                                aria-label="에이전트 이름"
                                className={styles.flex_input}
                            />
                            <Button variant="secondary" size="sm" type="submit">저장</Button>
                        </form>

                        <form
                            className={styles.inline_form}
                            onSubmit={(e) => {
                                e.preventDefault();
                                void onSaveAgentRole(agent.agent_id, roleDraft.trim());
                            }}
                        >
                            <Input
                                value={roleDraft}
                                onChange={(e) => setRoleDraft(e.target.value)}
                                placeholder="역할"
                                aria-label="에이전트 역할"
                                className={styles.flex_input}
                            />
                            <Button variant="secondary" size="sm" type="submit">저장</Button>
                        </form>
                    </div>

                    <div className={styles.card}>
                        <h4>빠른 메시지 보내기</h4>
                        <form
                            className={styles.stack_form}
                            onSubmit={async (e) => {
                                e.preventDefault();
                                const text = msgDraft.trim();
                                if(!text) return;
                                await onSendDirectMessage(agent.agent_id, text);
                                setMsgDraft("");
                            }}
                        >
                            <TextArea
                                value={msgDraft}
                                onChange={(e) => setMsgDraft(e.target.value)}
                                placeholder={`${agent.name}에게 보낼 내용을 입력합니다`}
                                aria-label="빠른 메시지 내용"
                                className={styles.msg_area}
                            />
                            <div className={styles.between_row}>
                                {agent.ended ? (
                                    <Button variant="danger-soft" size="sm" onPress={() => onDeleteEndedAgent(agent.agent_id)}>삭제</Button>
                                ) : (
                                    <Button variant="danger-soft" size="sm" onPress={() => onRetireAgent(agent.agent_id)}>내리기</Button>
                                )}
                                <Button variant="primary" size="sm" type="submit" isDisabled={!msgDraft.trim()}>전송</Button>
                            </div>
                        </form>
                    </div>

                    <div className={styles.card}>
                        <h4>대기 메시지 ({pending.length}) · 체크포인트 ({checkpoints.length})</h4>
                        {pending.length === 0 ? (
                            <small className={styles.muted}>대기 중인 메시지가 없습니다.</small>
                        ) : (
                            pending.slice(0, 4).map((item) => (
                                <div key={item.id} className={styles.static_item}>
                                    <div className={styles.stream_head}>
                                        <span>#{item.id} {item.from_name}</span>
                                        <span className="tabular">{formatAgo(item.created_at)}</span>
                                    </div>
                                    <p className={styles.pre_wrap}>{item.preview}</p>
                                </div>
                            ))
                        )}
                        {checkpoints.slice(0, 3).map((cp) => (
                            <div key={cp.id} className={styles.static_item}>
                                <div className={styles.stream_head}>
                                    <span>체크포인트 #{cp.id}</span>
                                    <span className="tabular">{formatAgo(cp.created_at)}</span>
                                </div>
                                <p className={styles.pre_wrap}>{cp.body}</p>
                            </div>
                        ))}
                    </div>

                    {streamCard}
                </div>
            </aside>
        );
    }

    if(mode === "task" && taskDetail != null) {
        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong>#{taskDetail.id} {taskDetail.title}</strong>
                    <TaskStatusTag status={taskDetail.status} />
                </div>

                <div className={styles.body}>
                    <div className={styles.card}>
                        <h4>상태 관리</h4>
                        <div className={styles.between_row}>
                            <div className={styles.chip_row}>
                                {taskDetail.status !== "open" && (
                                    <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(taskDetail, "open")}>진행</Button>
                                )}
                                {taskDetail.status !== "waiting" && (
                                    <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(taskDetail, "waiting")}>대기</Button>
                                )}
                                {taskDetail.status !== "done" && (
                                    <Button variant="primary" size="sm" onPress={() => onMoveTaskStatus(taskDetail, "done")}>완료</Button>
                                )}
                            </div>
                            <Button variant="danger-soft" size="sm" onPress={() => onDeleteTask(taskDetail.id)}>삭제</Button>
                        </div>
                        {taskDetail.waiting_on && (
                            <div className={styles.wait_box}>
                                <strong>대기 사유</strong> {taskDetail.waiting_on}
                            </div>
                        )}
                    </div>

                    <div className={styles.card}>
                        <h4>지시 내역 ({(taskDetail.instructions ?? []).length})</h4>
                        {(taskDetail.instructions ?? []).map((entry, idx) => (
                            <div key={idx} className={styles.static_item}>
                                <div className={styles.stream_head}>
                                    <span>{entry.by}</span>
                                    <span className="tabular">{formatAgo(entry.at)}</span>
                                </div>
                                <p className={styles.pre_wrap}>{entry.text}</p>
                            </div>
                        ))}
                    </div>

                    <div className={styles.card}>
                        <h4>진행 기록 ({(taskDetail.progress ?? []).length})</h4>
                        {(taskDetail.progress ?? []).length === 0 ? (
                            <small className={styles.muted}>진행 기록이 없습니다.</small>
                        ) : (
                            (taskDetail.progress ?? []).map((entry, idx) => (
                                <div key={idx} className={styles.static_item}>
                                    <div className={styles.stream_head}>
                                        <span>{entry.by}</span>
                                        <span className="tabular">{formatAgo(entry.at)}</span>
                                    </div>
                                    <p className={styles.pre_wrap}>{entry.text}</p>
                                </div>
                            ))
                        )}
                    </div>

                    {streamCard}
                </div>
            </aside>
        );
    }

    if(mode === "message" && messageDetail != null) {
        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong>메시지 #{messageDetail.id}</strong>
                    <MessageKindTag kind={messageDetail.kind} posted={messageDetail.posted} />
                </div>

                <div className={styles.body}>
                    <div className={styles.card}>
                        <div className={styles.stream_head}>
                            <span><strong>{messageDetail.from_name}</strong> -&gt; {messageDetail.to_name || "전체"}</span>
                            <span className="tabular">{formatAgo(messageDetail.at)}</span>
                        </div>
                        <p className={styles.pre_wrap}>{messageDetail.text}</p>
                        <div className={styles.end_row}>
                            <Button variant="secondary" size="sm" onPress={() => onReplyMessage(messageDetail.id, messageDetail.from_name)}>답장</Button>
                            <Button variant="danger-soft" size="sm" onPress={() => onDeleteMessage(messageDetail.id)}>삭제</Button>
                        </div>
                    </div>

                    {streamCard}
                </div>
            </aside>
        );
    }

    return (
        <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
            <div className={styles.head}>
                <strong>상세 인스펙터</strong>
                <span className={styles.chip}>대기</span>
            </div>
            <div className={styles.body}>
                <div className={styles.card}>
                    <h4>선택된 항목 없음</h4>
                    <small className={styles.muted}>
                        가운데 목록에서 에이전트, 작업 카드 또는 메시지를 클릭하면 상세 정보와 빠른 조작 도구가 여기에 표시됩니다.
                    </small>
                </div>
                {streamCard}
            </div>
        </aside>
    );
}
