import type { BlockRecord, DocumentBlock } from "./blocks";

export type BlockChange =
    | { kind: "changed"; before: BlockRecord; after: DocumentBlock }
    | { kind: "added"; after: DocumentBlock }
    | { kind: "removed"; before: BlockRecord; index: number };   // index: 예전 목록 안의 위치

/** 비교표(칸 수)가 이보다 커지면 맞추기를 포기하고 앞쪽을 모두 지움, 뒤쪽을 모두 추가로 본다(놓치지 않고 더 많이 알린다) */
const MAX_DIFF_CELLS = 16_000_000;

function compareMatched(before: BlockRecord, after: DocumentBlock, changes: BlockChange[]): void {
    if(before.hash != after.hash) {
        changes.push({ kind: "changed", before: before, after: after });
    }
}

/** 열쇠가 같은 블록끼리 순서대로 짝짓고(최장 공통 부분 수열), 짝이 없는 것은 지움 · 추가로 둔다. */
function diffMiddle(before: BlockRecord[], offset: number, after: DocumentBlock[], changes: BlockChange[]): void {
    const beforeCount = before.length;
    const afterCount = after.length;
    const width = afterCount + 1;
    if(beforeCount == 0 || afterCount == 0 || (beforeCount + 1) * width > MAX_DIFF_CELLS) {
        for(let position = 0; position < before.length; position += 1) {
            changes.push({ kind: "removed", before: before[position], index: offset + position });
        }
        for(const block of after) {
            changes.push({ kind: "added", after: block });
        }
        return;
    }

    // lengths[i * width + j] = before[i..] 와 after[j..] 의 공통 부분 수열 길이. 길이는 짧은 쪽을 넘지 못하고 칸 수 상한 때문에 4000 안쪽이라 Uint16 에 든다.
    const lengths = new Uint16Array((beforeCount + 1) * width);
    for(let row = beforeCount - 1; row >= 0; row -= 1) {
        for(let column = afterCount - 1; column >= 0; column -= 1) {
            if(before[row].key == after[column].key) {
                lengths[row * width + column] = lengths[(row + 1) * width + column + 1] + 1;
            }
            else {
                lengths[row * width + column] = Math.max(lengths[(row + 1) * width + column], lengths[row * width + column + 1]);
            }
        }
    }

    let row = 0;
    let column = 0;
    while(row < beforeCount && column < afterCount) {
        if(before[row].key == after[column].key) {
            compareMatched(before[row], after[column], changes);
            row += 1;
            column += 1;
        }
        else if(lengths[(row + 1) * width + column] >= lengths[row * width + column + 1]) {
            changes.push({ kind: "removed", before: before[row], index: offset + row });
            row += 1;
        }
        else {
            changes.push({ kind: "added", after: after[column] });
            column += 1;
        }
    }
    while(row < beforeCount) {
        changes.push({ kind: "removed", before: before[row], index: offset + row });
        row += 1;
    }
    while(column < afterCount) {
        changes.push({ kind: "added", after: after[column] });
        column += 1;
    }
}

/**
 * 예전 블록 목록과 지금 블록 목록의 차이를 문서 순서대로 준다.
 * 짝(같은 열쇠)인데 해시가 다르면 changed, 지금에만 있으면 added, 예전에만 있으면 removed.
 * 위치만 밀린 블록은 나오지 않고, 같은 제목이 되풀이돼도 순서대로 짝지어진다. 제목이 바뀐 블록은 removed 와 added 다.
 */
export function diffBlocks(before: BlockRecord[], after: DocumentBlock[]): BlockChange[] {
    const changes: BlockChange[] = [];

    let prefix = 0;
    while(prefix < before.length && prefix < after.length && before[prefix].key == after[prefix].key) {
        compareMatched(before[prefix], after[prefix], changes);
        prefix += 1;
    }
    let beforeEnd = before.length;
    let afterEnd = after.length;
    while(beforeEnd > prefix && afterEnd > prefix && before[beforeEnd - 1].key == after[afterEnd - 1].key) {
        beforeEnd -= 1;
        afterEnd -= 1;
    }

    diffMiddle(before.slice(prefix, beforeEnd), prefix, after.slice(prefix, afterEnd), changes);

    for(let offset = 0; beforeEnd + offset < before.length; offset += 1) {
        compareMatched(before[beforeEnd + offset], after[afterEnd + offset], changes);
    }
    return changes;
}
