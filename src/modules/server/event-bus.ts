import { $logger } from "../../_libs/logger";
import type { BoardChangeEvent, BoardChangeKind } from "./contracts";

export type EventListener = (event: BoardChangeEvent) => void;

/**
 * In-process broadcast bus owned by concos-server. Emits monotonically sequenced
 * change notifications to WakeHub, IPC board subscribers, and any attached web UI.
 */
export class EventBus {
    private sequence = 0;
    private readonly listeners = new Set<EventListener>();

    emit(kind: BoardChangeKind): BoardChangeEvent {
        this.sequence += 1;
        const event: BoardChangeEvent = {
            seq: this.sequence,
            kind: kind,
            at: new Date().toISOString(),
        };
        for(const listener of [...this.listeners]) {
            try {
                listener(event);
            }
            catch(ex) {
                $logger.error(ex, `event bus listener failed (${kind} #${event.seq})`);
            }
        }
        return event;
    }

    subscribe(listener: EventListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    get currentSeq(): number {
        return this.sequence;
    }

    get subscriberCount(): number {
        return this.listeners.size;
    }
}
