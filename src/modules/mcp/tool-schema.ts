/** The part of JSON Schema the concos tool inputs use. tools/list sends these objects as they are. */
export type ValueSchema =
    | { type: "string"; minLength?: number; maxLength?: number; enum?: readonly string[]; description?: string }
    | { type: "integer"; minimum?: number; maximum?: number; description?: string }
    | { type: "number"; minimum?: number; maximum?: number; description?: string }
    | { type: "boolean"; const?: boolean; description?: string }
    | { type: "array"; items: ValueSchema; minItems?: number; maxItems?: number; description?: string }
    | {
        type: "object";
        properties?: Record<string, ValueSchema>;
        required?: readonly string[];
        additionalProperties?: boolean | ValueSchema;
        description?: string;
    }
    | { anyOf: ValueSchema[]; description?: string };

export interface InputSchema {
    $schema: string;
    type: "object";
    properties: Record<string, ValueSchema>;
    required?: string[];
}

/** `unknown` lists the given fields the schema does not name. */
export type ArgumentCheck = { ok: true; values: Record<string, unknown> } | { ok: false; problems: string[]; unknown: string[] };

const JSON_SCHEMA_DRAFT = "http://json-schema.org/draft-07/schema#";

/** A tool's input schema; `required` is left out when nothing is required, as clients have seen it so far. */
export function inputSchema(properties: Record<string, ValueSchema>, required: string[] = []): InputSchema {
    const schema: InputSchema = { $schema: JSON_SCHEMA_DRAFT, type: "object", properties: properties };
    if(required.length > 0) {
        schema.required = required;
    }
    return schema;
}

function kindName(schema: ValueSchema): string {
    if("anyOf" in schema) {
        return "a value";
    }
    if(schema.type == "string") {
        return "a string";
    }
    if(schema.type == "integer") {
        return "an integer";
    }
    if(schema.type == "number") {
        return "a number";
    }
    if(schema.type == "boolean") {
        return "true or false";
    }
    if(schema.type == "object") {
        return "an object";
    }
    return "a list";
}

function matchesKind(schema: ValueSchema, value: unknown): boolean {
    if("anyOf" in schema) {
        return false;
    }
    if(schema.type == "string") {
        return typeof value == "string";
    }
    if(schema.type == "integer" || schema.type == "number") {
        return typeof value == "number";
    }
    if(schema.type == "boolean") {
        return typeof value == "boolean";
    }
    if(schema.type == "object") {
        return typeof value == "object" && value != null && Array.isArray(value) == false;
    }
    return Array.isArray(value);
}

function checkValue(schema: ValueSchema, value: unknown, path: string, problems: string[]): void {
    if("anyOf" in schema) {
        const matching = schema.anyOf.filter((option) => matchesKind(option, value));
        if(matching.length == 0) {
            problems.push(`${path} must be ${schema.anyOf.map(kindName).join(" or ")}`);
            return;
        }
        if(matching.length == 1) {
            checkValue(matching[0], value, path, problems);
            return;
        }
        // Multiple alternatives share the same JS kind (e.g. object union): accept if any alternative passes.
        let bestProblems: string[] | null = null;
        for(const option of matching) {
            const candidateProblems: string[] = [];
            checkValue(option, value, path, candidateProblems);
            if(candidateProblems.length == 0) {
                return;
            }
            if(bestProblems == null || candidateProblems.length < bestProblems.length) {
                bestProblems = candidateProblems;
            }
        }
        if(bestProblems != null) {
            problems.push(...bestProblems);
        }
        return;
    }

    if(schema.type == "string") {
        if(typeof value != "string") {
            problems.push(`${path} must be a string`);
            return;
        }
        if(schema.enum != null && schema.enum.includes(value) == false) {
            problems.push(`${path} must be one of ${schema.enum.join(", ")}`);
        }
        if(schema.minLength != null && value.length < schema.minLength) {
            if(schema.minLength == 1) {
                problems.push(`${path} must not be empty`);
            }
            else {
                problems.push(`${path} must have at least ${schema.minLength} characters`);
            }
        }
        if(schema.maxLength != null && value.length > schema.maxLength) {
            problems.push(`${path} must have at most ${schema.maxLength} characters`);
        }
        return;
    }

    if(schema.type == "integer") {
        if(typeof value != "number" || Number.isInteger(value) == false) {
            problems.push(`${path} must be an integer`);
            return;
        }
        if(schema.minimum != null && value < schema.minimum) {
            problems.push(`${path} must be at least ${schema.minimum}`);
        }
        if(schema.maximum != null && value > schema.maximum) {
            problems.push(`${path} must be at most ${schema.maximum}`);
        }
        return;
    }

    if(schema.type == "number") {
        if(typeof value != "number" || Number.isFinite(value) == false) {
            problems.push(`${path} must be a number`);
            return;
        }
        if(schema.minimum != null && value < schema.minimum) {
            problems.push(`${path} must be at least ${schema.minimum}`);
        }
        if(schema.maximum != null && value > schema.maximum) {
            problems.push(`${path} must be at most ${schema.maximum}`);
        }
        return;
    }

    if(schema.type == "boolean") {
        if(typeof value != "boolean") {
            problems.push(`${path} must be true or false`);
            return;
        }
        if(schema.const !== undefined && value !== schema.const) {
            problems.push(`${path} must be ${String(schema.const)}`);
        }
        return;
    }

    if(schema.type == "object") {
        if(typeof value != "object" || value == null || Array.isArray(value) == true) {
            problems.push(`${path} must be an object`);
            return;
        }
        const record = value as Record<string, unknown>;
        const properties = schema.properties ?? {};
        for(const reqName of schema.required ?? []) {
            if(record[reqName] === undefined) {
                problems.push(`${path}.${reqName} is required`);
            }
        }
        for(const [key, itemValue] of Object.entries(record)) {
            if(itemValue === undefined) {
                continue;
            }
            if(Object.hasOwn(properties, key) == true) {
                checkValue(properties[key], itemValue, `${path}.${key}`, problems);
                continue;
            }
            if(schema.additionalProperties === false) {
                problems.push(`${path}.${key} is not allowed`);
            }
            else if(typeof schema.additionalProperties == "object" && schema.additionalProperties != null) {
                checkValue(schema.additionalProperties, itemValue, `${path}.${key}`, problems);
            }
        }
        return;
    }

    if(Array.isArray(value) == false) {
        problems.push(`${path} must be a list`);
        return;
    }
    if(schema.minItems != null && value.length < schema.minItems) {
        if(schema.minItems == 1) {
            problems.push(`${path} must not be empty`);
        }
        else {
            problems.push(`${path} must have at least ${schema.minItems} items`);
        }
    }
    if(schema.maxItems != null && value.length > schema.maxItems) {
        problems.push(`${path} must have at most ${schema.maxItems} items`);
    }
    value.forEach((item, index) => checkValue(schema.items, item, `${path}[${index}]`, problems));
}

/**
 * Checks a tool call's arguments against the tool's input schema. Missing arguments count as an
 * empty object. A field the schema does not name is a problem, described by `describeUnknown`:
 * the MCP SDK the tools were first served with dropped such fields without a word, so a `role`
 * given to `join` vanished while the call looked fine (2026-10-25 report).
 */
export function checkArguments(schema: InputSchema, input: unknown, describeUnknown = (name: string) => `${name} is not an argument`): ArgumentCheck {
    const given = input ?? {};
    if(typeof given != "object" || Array.isArray(given) == true) {
        return { ok: false, problems: ["arguments must be an object"], unknown: [] };
    }
    const fields = given as Record<string, unknown>;
    const problems: string[] = [];
    const values: Record<string, unknown> = {};
    const unknown = Object.keys(fields).filter((name) => Object.hasOwn(schema.properties, name) == false);
    // only an absent field is missing; null is a value of the wrong type, as the schema tells clients
    for(const name of schema.required ?? []) {
        if(fields[name] === undefined) {
            problems.push(`${name} is required`);
        }
    }
    for(const [name, propertySchema] of Object.entries(schema.properties)) {
        const value = fields[name];
        if(value === undefined) {
            continue;
        }
        checkValue(propertySchema, value, name, problems);
        values[name] = value;
    }
    problems.push(...unknown.map(describeUnknown));
    if(problems.length > 0) {
        return { ok: false, problems: problems, unknown: unknown };
    }
    return { ok: true, values: values };
}
