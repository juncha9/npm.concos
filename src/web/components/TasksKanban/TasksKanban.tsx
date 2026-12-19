import { useState } from "react";
import {
    closestCenter,
    DndContext,
    DragOverlay,
    KeyboardSensor,
    PointerSensor,
    pointerWithin,
    rectIntersection,
    useDroppable,
    useSensor,
    useSensors,
    type Collision,
    type CollisionDetection,
    type DragEndEvent,
    type DragStartEvent,
    type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "@iconify/react";
import { Button, Card, Chip, Input, Label, Spinner, TextArea } from "@heroui/react";
import type { TaskStatus, TaskSummary } from "@/_defs/types";
import { formatAgo, projectName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import styles from "./TasksKanban.module.scss";

const COLUMNS: Array<{ status: TaskStatus; label: string }> = [
    { status: "open", label: "진행 중" },
    { status: "waiting", label: "대기 중" },
    { status: "done", label: "완료" },
];

function containerId(status: TaskStatus): string {
    return `col:${status}`;
}

function taskItemId(id: number): string {
    return `task:${id}`;
}

function isContainerId(id: UniqueIdentifier): boolean {
    return String(id).startsWith("col:");
}

function parseContainerStatus(id: UniqueIdentifier): TaskStatus | null {
    const raw = String(id);
    if(raw === "col:open") return "open";
    if(raw === "col:waiting") return "waiting";
    if(raw === "col:done") return "done";
    return null;
}

function parseTaskId(id: UniqueIdentifier): number | null {
    const raw = String(id);
    if(raw.startsWith("task:") == false) {
        return null;
    }
    const parsed = Number(raw.slice(5));
    return Number.isFinite(parsed) ? parsed : null;
}

function preferItems(collisions: Collision[]): Collision[] {
    const items = collisions.filter((collision) => isContainerId(collision.id) == false);
    return items.length > 0 ? items : collisions;
}

const kanbanCollisionDetection: CollisionDetection = (args) => {
    const byPointer = preferItems(pointerWithin(args));
    if(byPointer.length > 0) {
        return byPointer;
    }
    const byRect = preferItems(rectIntersection(args));
    if(byRect.length > 0) {
        return byRect;
    }
    return closestCenter(args);
};

interface KanbanCardProps {
    task: TaskSummary;
    selected: boolean;
    onSelect: (taskId: number) => void;
    onMoveStatus: (task: TaskSummary, nextStatus: TaskStatus) => void;
}

function SortableKanbanCard({ task, selected, onSelect, onMoveStatus }: KanbanCardProps) {
    const {
        attributes,
        listeners,
        setNodeRef,
        setActivatorNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: taskItemId(task.id) });

    const dragStyle = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    const people = (task.on && task.on.length > 0) ? task.on.join(", ") : "배정 없음";

    return (
        <article
            ref={setNodeRef}
            style={dragStyle}
            className={`${styles.card} ${selected ? styles.selected : ""} ${isDragging ? styles.dragging : ""}`}
            data-task-id={task.id}
            data-task-status={task.status}
            role="button"
            tabIndex={0}
            aria-label={`작업 #${task.id} ${task.title}`}
            onClick={() => onSelect(task.id)}
            onKeyDown={(e) => {
                if(e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    onSelect(task.id);
                }
            }}
        >
            <div className={styles.card_top}>
                <div className={styles.card_top_left}>
                    <button
                        ref={setActivatorNodeRef}
                        type="button"
                        className={styles.drag_handle}
                        aria-label={`작업 #${task.id} 끌어서 이동`}
                        onClick={(e) => e.stopPropagation()}
                        {...attributes}
                        {...listeners}
                    >
                        <Icon icon={ICONS.grip} width={14} height={14} />
                    </button>
                    <span className={`${styles.task_id} mono`}>#{task.id}</span>
                    <Chip variant="soft" size="sm" className={styles.project_chip}>{projectName(task.workspace_path)}</Chip>
                </div>
                <span className={`${styles.updated} tabular`}>{formatAgo(task.updated_at)}</span>
            </div>

            <div className={styles.title}>{task.title}</div>

            {task.waiting_on && (
                <div className={styles.wait_box}>{task.waiting_on}</div>
            )}

            <div className={styles.foot} onClick={(e) => e.stopPropagation()}>
                <span className={styles.people} title={people}>{people}</span>
                <div className={styles.moves}>
                    {task.status !== "open" && (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.move_btn}
                            data-action="task-status"
                            data-task-id={task.id}
                            data-status="open"
                            onPress={() => onMoveStatus(task, "open")}
                        >
                            진행
                        </Button>
                    )}
                    {task.status !== "waiting" && (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.move_btn}
                            data-action="open-waiting-modal"
                            data-task-id={task.id}
                            onPress={() => onMoveStatus(task, "waiting")}
                        >
                            대기
                        </Button>
                    )}
                    {task.status !== "done" && (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.move_btn}
                            data-action="task-status"
                            data-task-id={task.id}
                            data-status="done"
                            onPress={() => onMoveStatus(task, "done")}
                        >
                            완료
                        </Button>
                    )}
                </div>
            </div>
        </article>
    );
}

interface KanbanColumnProps {
    status: TaskStatus;
    label: string;
    tasks: TaskSummary[];
    selectedTaskId: number | null;
    onSelect: (taskId: number) => void;
    onMoveStatus: (task: TaskSummary, nextStatus: TaskStatus) => void;
}

function KanbanColumn({ status, label, tasks, selectedTaskId, onSelect, onMoveStatus }: KanbanColumnProps) {
    const { setNodeRef, isOver } = useDroppable({ id: containerId(status) });

    return (
        <div
            ref={setNodeRef}
            className={`${styles.column} ${isOver ? styles.drag_over : ""}`}
            data-kanban-col={status}
        >
            <div className={styles.col_head}>
                <span className={styles.col_title}>
                    <span className={`${styles.dot} ${styles[`dot_${status}`]}`} aria-hidden="true" />
                    <span>{label}</span>
                </span>
                <Chip variant="soft" size="sm" className={`${styles.count_chip} tabular`}>{tasks.length}</Chip>
            </div>

            <SortableContext items={tasks.map((t) => taskItemId(t.id))} strategy={verticalListSortingStrategy}>
                <div className={styles.col_list}>
                    {tasks.length === 0 ? (
                        <div className={styles.col_empty}>{label} 작업이 없습니다.</div>
                    ) : (
                        tasks.map((task) => (
                            <SortableKanbanCard
                                key={task.id}
                                task={task}
                                selected={selectedTaskId === task.id}
                                onSelect={onSelect}
                                onMoveStatus={onMoveStatus}
                            />
                        ))
                    )}
                </div>
            </SortableContext>
        </div>
    );
}

interface TasksKanbanProps {
    tasks: TaskSummary[];
    loading: boolean;
    showNewTaskForm: boolean;
    selectedTaskId: number | null;
    onCloseNewTask: () => void;
    onCreateTask: (payload: { title: string; instruction: string; waitingOn?: string }) => Promise<boolean>;
    onSelectTask: (taskId: number) => void;
    onMoveTaskStatus: (task: TaskSummary, nextStatus: TaskStatus) => void;
}

export function TasksKanban({
    tasks,
    loading,
    showNewTaskForm,
    selectedTaskId,
    onCloseNewTask,
    onCreateTask,
    onSelectTask,
    onMoveTaskStatus,
}: TasksKanbanProps) {
    const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
    const [newTitle, setNewTitle] = useState("");
    const [newInstruction, setNewInstruction] = useState("");
    const [newWaitingOn, setNewWaitingOn] = useState("");
    const [creating, setCreating] = useState(false);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );

    const activeTask = activeTaskId != null ? tasks.find((t) => t.id === activeTaskId) ?? null : null;

    const handleDragStart = (event: DragStartEvent) => {
        setActiveTaskId(parseTaskId(event.active.id));
    };

    const handleDragEnd = (event: DragEndEvent) => {
        setActiveTaskId(null);
        const { active, over } = event;
        if(!over) {
            return;
        }
        const draggedId = parseTaskId(active.id);
        if(draggedId == null) {
            return;
        }
        const draggedTask = tasks.find((t) => t.id === draggedId);
        if(!draggedTask) {
            return;
        }

        let targetStatus: TaskStatus | null = parseContainerStatus(over.id);
        if(targetStatus == null) {
            const overTaskId = parseTaskId(over.id);
            const overTask = overTaskId != null ? tasks.find((t) => t.id === overTaskId) : null;
            targetStatus = overTask ? overTask.status : null;
        }

        if(targetStatus == null || targetStatus === draggedTask.status) {
            return;
        }
        onMoveTaskStatus(draggedTask, targetStatus);
    };

    const handleCreateSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const title = newTitle.trim();
        const instruction = newInstruction.trim();
        const waitingOn = newWaitingOn.trim();
        if(!title || !instruction || creating) {
            return;
        }
        setCreating(true);
        try {
            const ok = await onCreateTask({ title, instruction, waitingOn: waitingOn || undefined });
            if(ok) {
                setNewTitle("");
                setNewInstruction("");
                setNewWaitingOn("");
            }
        }
        finally {
            setCreating(false);
        }
    };

    if(loading) {
        return (
            <div className={styles.tasks_kanban}>
                <div className={styles.empty_loading}>
                    <Spinner size="sm" color="accent" />
                    <span>작업 목록을 불러오는 중입니다.</span>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.tasks_kanban}>
            {showNewTaskForm && (
                <Card className={styles.new_task_card}>
                    <Card.Header className={styles.card_header}>
                        <Card.Title>새 작업 만들기</Card.Title>
                    </Card.Header>
                    <Card.Content>
                        <form className={styles.new_form} onSubmit={handleCreateSubmit}>
                            <div className={styles.field_group}>
                                <Label htmlFor="new-task-title">제목</Label>
                                <Input
                                    id="new-task-title"
                                    value={newTitle}
                                    onChange={(e) => setNewTitle(e.target.value)}
                                    placeholder="작업 제목을 입력합니다"
                                    maxLength={100}
                                    required
                                />
                            </div>
                            <div className={styles.field_group}>
                                <Label htmlFor="new-task-instruction">지시 내용</Label>
                                <TextArea
                                    id="new-task-instruction"
                                    value={newInstruction}
                                    onChange={(e) => setNewInstruction(e.target.value)}
                                    placeholder="에이전트가 수행할 지시 내용을 입력합니다"
                                    maxLength={2000}
                                    required
                                />
                            </div>
                            <div className={styles.field_group}>
                                <Label htmlFor="new-task-waiting">대기 사유 (선택)</Label>
                                <Input
                                    id="new-task-waiting"
                                    value={newWaitingOn}
                                    onChange={(e) => setNewWaitingOn(e.target.value)}
                                    placeholder="입력하면 대기 중 상태로 생성합니다"
                                    maxLength={200}
                                />
                            </div>
                            <div className={styles.form_actions}>
                                <Button variant="secondary" size="sm" type="button" onPress={onCloseNewTask}>취소</Button>
                                <Button variant="primary" size="sm" type="submit" isDisabled={creating}>저장</Button>
                            </div>
                        </form>
                    </Card.Content>
                </Card>
            )}

            <DndContext
                sensors={sensors}
                collisionDetection={kanbanCollisionDetection}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
            >
                <div className={styles.board}>
                    {COLUMNS.map((col) => (
                        <KanbanColumn
                            key={col.status}
                            status={col.status}
                            label={col.label}
                            tasks={tasks.filter((t) => t.status === col.status)}
                            selectedTaskId={selectedTaskId}
                            onSelect={onSelectTask}
                            onMoveStatus={onMoveTaskStatus}
                        />
                    ))}
                </div>

                <DragOverlay>
                    {activeTask && (
                        <div className={`${styles.card} ${styles.overlay_card}`}>
                            <div className={styles.card_top}>
                                <span className={`${styles.task_id} mono`}>#{activeTask.id}</span>
                                <Chip variant="soft" size="sm" className={styles.project_chip}>{projectName(activeTask.workspace_path)}</Chip>
                            </div>
                            <div className={styles.title}>{activeTask.title}</div>
                        </div>
                    )}
                </DragOverlay>
            </DndContext>
        </div>
    );
}
