import { useEffect, useRef, useState } from "react";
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
import { useTick } from "@/_libs/use-tick";
import { TaskAgents } from "./TaskAgents";
import styles from "./TasksKanban.module.scss";

const COLUMNS: Array<{ status: TaskStatus; label: string; emptyText: string }> = [
    { status: "open", label: "진행 중", emptyText: "진행 중인 작업이 없습니다." },
    { status: "waiting", label: "대기 중", emptyText: "대기 중인 작업이 없습니다." },
    { status: "done", label: "완료", emptyText: "완료한 작업이 없습니다." },
];

const COLUMN_PAGE_SIZE = 10;

const DEFAULT_VISIBLE_LIMITS: Record<TaskStatus, number> = {
    open: COLUMN_PAGE_SIZE,
    waiting: COLUMN_PAGE_SIZE,
    done: COLUMN_PAGE_SIZE,
};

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
}

function SortableKanbanCard({ task, selected, onSelect }: KanbanCardProps) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: taskItemId(task.id) });

    const dragStyle = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    const { onKeyDown: dndKeyDown, ...restListeners } = listeners ?? {};

    return (
        <article
            ref={setNodeRef}
            style={dragStyle}
            className={`${styles.card} ${selected ? styles.selected : ""} ${isDragging ? styles.dragging : ""}`}
            data-task-id={task.id}
            data-task-status={task.status}
            {...attributes}
            {...restListeners}
            role="button"
            tabIndex={0}
            aria-label={`작업 #${task.id} ${task.title}`}
            onClick={() => onSelect(task.id)}
            onKeyDown={(e) => {
                if(e.target === e.currentTarget && e.key === "Enter") {
                    e.preventDefault();
                    onSelect(task.id);
                    return;
                }
                dndKeyDown?.(e);
            }}
        >
            <div className={styles.card_top}>
                <div className={styles.card_top_left}>
                    <span className={styles.drag_handle} aria-hidden="true">
                        <Icon icon={ICONS.grip} width={14} height={14} />
                    </span>
                    <span className={`${styles.task_id} mono`}>#{task.id}</span>
                    <Chip variant="soft" size="sm" className={styles.project_chip}><Chip.Label className={styles.project_label}>{projectName(task.workspace_path)}</Chip.Label></Chip>
                </div>
                <span className={`${styles.updated} tabular`}>{formatAgo(task.updated_at)}</span>
            </div>

            <div className={styles.title}>{task.title}</div>

            {task.waiting_on && (
                <div className={styles.wait_box}>{task.waiting_on}</div>
            )}

            {((task.on?.length ?? 0) > 0 || (task.working?.length ?? 0) > 0) && (
                <div className={styles.foot}>
                    <TaskAgents on={task.on} working={task.working} />
                </div>
            )}
        </article>
    );
}

interface KanbanColumnProps {
    status: TaskStatus;
    label: string;
    tasks: TaskSummary[];
    /** Tasks the column has, when the server holds more than `tasks`. */
    total: number;
    visibleLimit: number;
    /** The text of a column with no cards. */
    emptyText: string;
    canSearchOlder: boolean;
    onSearchOlder: () => void;
    selectedTaskId: number | null;
    onSelect: (taskId: number) => void;
    onShowMore: () => void;
    onCollapse: () => void;
}

function KanbanColumn({
    status,
    label,
    tasks,
    total,
    visibleLimit,
    emptyText,
    canSearchOlder,
    onSearchOlder,
    selectedTaskId,
    onSelect,
    onShowMore,
    onCollapse,
}: KanbanColumnProps) {
    const { setNodeRef, isOver } = useDroppable({ id: containerId(status) });
    const visibleTasks = tasks.slice(0, visibleLimit);
    const remainingCount = Math.max(0, total - visibleTasks.length);
    const isExpanded = visibleLimit > COLUMN_PAGE_SIZE && tasks.length > COLUMN_PAGE_SIZE;

    return (
        <div
            ref={setNodeRef}
            className={`${styles.column} ${isOver ? styles.drag_over : ""}`}
            data-kanban-col={status}
        >
            <div className={styles.col_head}>
                <h2 className={styles.col_title}>
                    <span className={`${styles.dot} ${styles[`dot_${status}`]}`} aria-hidden="true" />
                    <span>{label}</span>
                </h2>
                <Chip variant="soft" size="sm" className={`${styles.count_chip} tabular`}>{total}</Chip>
            </div>

            <SortableContext items={visibleTasks.map((t) => taskItemId(t.id))} strategy={verticalListSortingStrategy}>
                <div className={styles.col_list}>
                    {tasks.length === 0 ? (
                        <div className={styles.col_empty}>{emptyText}</div>
                    ) : (
                        visibleTasks.map((task) => (
                            <SortableKanbanCard
                                key={task.id}
                                task={task}
                                selected={selectedTaskId === task.id}
                                onSelect={onSelect}
                            />
                        ))
                    )}
                </div>
            </SortableContext>

            {(remainingCount > 0 || isExpanded || canSearchOlder) && (
                <div className={styles.col_more}>
                    {remainingCount > 0 && (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.more_btn}
                            data-action="kanban-show-more"
                            data-col-status={status}
                            onPress={onShowMore}
                        >
                            더보기 ({remainingCount}건 남음)
                        </Button>
                    )}
                    {remainingCount === 0 && canSearchOlder && (
                        <Button variant="secondary" size="sm" className={styles.more_btn} data-action="kanban-search-older" onPress={onSearchOlder}>
                            이전 완료 작업에서 찾기
                        </Button>
                    )}
                    {isExpanded && (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.collapse_btn}
                            data-action="kanban-collapse"
                            data-col-status={status}
                            onPress={onCollapse}
                        >
                            접기
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}

interface TasksKanbanProps {
    tasks: TaskSummary[];
    loading: boolean;
    showNewTaskForm: boolean;
    selectedTaskId: number | null;
    searchQuery?: string;
    onClearSearch?: () => void;
    filterResetKey?: string;
    /** Done tasks of the project, also those not loaded; null while searching. */
    doneTotal: number | null;
    /** While searching: done tasks not loaded yet can still be searched. */
    canSearchOlderDone: boolean;
    onLoadOlderDone: () => void;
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
    searchQuery = "",
    onClearSearch,
    filterResetKey,
    doneTotal,
    canSearchOlderDone,
    onLoadOlderDone,
    onCloseNewTask,
    onCreateTask,
    onSelectTask,
    onMoveTaskStatus,
}: TasksKanbanProps) {
    const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
    const [visibleLimits, setVisibleLimits] = useState<Record<TaskStatus, number>>(() => ({ ...DEFAULT_VISIBLE_LIMITS }));
    const [newTitle, setNewTitle] = useState("");
    const [newInstruction, setNewInstruction] = useState("");
    const [newWaitingOn, setNewWaitingOn] = useState("");
    const [creating, setCreating] = useState(false);
    const creatingRef = useRef(false);
    useTick();

    useEffect(() => {
        setVisibleLimits({ ...DEFAULT_VISIBLE_LIMITS });
    }, [filterResetKey]);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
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
        if(!title || !instruction || creatingRef.current == true) {
            return;
        }
        creatingRef.current = true;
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
            creatingRef.current = false;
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

            {searchQuery.trim() !== "" && tasks.length === 0 && (
                <div className={styles.search_empty}>
                    <span>&quot;{searchQuery.trim()}&quot;와 일치하는 작업이 없습니다.</span>
                    {onClearSearch != null && (
                        <Button variant="secondary" size="sm" onPress={onClearSearch}>검색어 지우기</Button>
                    )}
                </div>
            )}

            <DndContext
                sensors={sensors}
                collisionDetection={kanbanCollisionDetection}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
            >
                <div className={styles.board}>
                    {COLUMNS.map((col) => ({ ...col, tasks: tasks.filter((t) => t.status === col.status) })).map((col) => (
                        <KanbanColumn
                            key={col.status}
                            status={col.status}
                            label={col.label}
                            tasks={col.tasks}
                            total={col.status === "done" ? Math.max(doneTotal ?? 0, col.tasks.length) : col.tasks.length}
                            visibleLimit={visibleLimits[col.status]}
                            emptyText={searchQuery.trim() === "" ? col.emptyText : "일치하는 작업이 없습니다."}
                            canSearchOlder={col.status === "done" && canSearchOlderDone}
                            onSearchOlder={onLoadOlderDone}
                            selectedTaskId={selectedTaskId}
                            onSelect={onSelectTask}
                            onShowMore={() => {
                                if(col.status === "done" && visibleLimits.done + COLUMN_PAGE_SIZE > col.tasks.length && (doneTotal ?? 0) > col.tasks.length) {
                                    onLoadOlderDone();
                                }
                                setVisibleLimits((prev) => ({
                                    ...prev,
                                    [col.status]: prev[col.status] + COLUMN_PAGE_SIZE,
                                }));
                            }}
                            onCollapse={() => {
                                setVisibleLimits((prev) => ({
                                    ...prev,
                                    [col.status]: COLUMN_PAGE_SIZE,
                                }));
                            }}
                        />
                    ))}
                </div>

                <DragOverlay>
                    {activeTask && (
                        <div className={`${styles.card} ${styles.overlay_card}`}>
                            <div className={styles.card_top}>
                                <span className={`${styles.task_id} mono`}>#{activeTask.id}</span>
                                <Chip variant="soft" size="sm" className={styles.project_chip}><Chip.Label className={styles.project_label}>{projectName(activeTask.workspace_path)}</Chip.Label></Chip>
                            </div>
                            <div className={styles.title}>{activeTask.title}</div>
                        </div>
                    )}
                </DragOverlay>
            </DndContext>
        </div>
    );
}
