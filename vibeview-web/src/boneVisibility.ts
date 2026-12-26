import {boneParents} from './boneHierarchy.ts';
import type {Bone} from './types';

export type PartVisibilityState = 'visible' | 'partial' | 'hidden';
export interface BoneTree {
    parents: Map<string, Bone | undefined>;
    children: Map<string, string[]>;
    hierarchy: {name: string; depth: number}[];
    hasCubes: Set<string>;
}

export const boneLabel = (name: string) => name || '（空名称）';

export function buildBoneTree(bones: readonly Bone[]): BoneTree {
    const parents = boneParents(bones);
    const children = new Map<string, string[]>();
    const hasCubes = new Set<string>();
    const roots: string[] = [];
    for (const bone of bones) if (bone.cubes?.length) hasCubes.add(bone.name);
    for (const [name] of parents) children.set(name, []);
    for (const [name, parent] of parents) {
        (parent ? children.get(parent.name)! : roots).push(name);
    }
    const hierarchy: {name: string; depth: number}[] = [];
    const todo = roots.reverse().map(name => ({name, depth: 0}));
    while (todo.length) {
        const item = todo.pop()!;
        hierarchy.push(item);
        const list = children.get(item.name)!;
        for (let i = list.length - 1; i >= 0; i--) {
            todo.push({name: list[i], depth: item.depth + 1});
        }
    }
    return {parents, children, hierarchy, hasCubes};
}

export function boneDescendants(children: ReadonlyMap<string, readonly string[]>, name: string): string[] {
    const result = [name];
    for (let i = 0; i < result.length; i++) {
        for (const child of children.get(result[i]) ?? []) result.push(child);
    }
    return result;
}

function groupState(raw: PartVisibilityState, visibleMesh: boolean, hiddenMesh: boolean): PartVisibilityState {
    // Empty containers have no pixels of their own. Keep their explicit flags
    // for single-group edits and for branches with no geometry at all.
    if (visibleMesh) return hiddenMesh ? 'partial' : 'visible';
    return hiddenMesh ? 'hidden' : raw;
}

// One bottom-up pass for the whole list. Walking every row's subtree
// separately becomes quadratic when a model contains a long chain.
export function visibilityIndex(
    tree: Pick<BoneTree, 'hierarchy' | 'children'> & {hasCubes: ReadonlySet<string>},
    hidden: ReadonlySet<string>,
) {
    const rows = new Map<string, {
        raw: PartVisibilityState; state: PartVisibilityState; show: boolean; hiddenMesh: boolean; visibleMesh: boolean;
    }>();
    for (let i = tree.hierarchy.length - 1; i >= 0; --i) {
        const {name} = tree.hierarchy[i];
        const masked = hidden.has(name);
        let raw: PartVisibilityState = masked ? 'hidden' : 'visible';
        const meshed = tree.hasCubes.has(name);
        let visibleMesh = meshed && !masked, hiddenMesh = meshed && masked;
        for (const key of tree.children.get(name)!) {
            const child = rows.get(key)!;
            if (child.raw !== raw) raw = 'partial';
            hiddenMesh ||= child.hiddenMesh;
            visibleMesh ||= child.visibleMesh;
        }
        const state = groupState(raw, visibleMesh, hiddenMesh);
        rows.set(name, {raw, state, show: state === 'partial' ? masked : state === 'hidden', hiddenMesh, visibleMesh});
    }
    return rows;
}

export function partVisibilityState(
    hidden: ReadonlySet<string> | undefined,
    children: ReadonlyMap<string, readonly string[]>,
    name: string,
    hasCubes?: ReadonlySet<string>,
): PartVisibilityState {
    if (!hidden?.size) return 'visible';
    const list = boneDescendants(children, name);
    let count = 0, visibleMesh = false, hiddenMesh = false;
    for (const key of list) {
        const masked = hidden.has(key);
        if (masked) count++;
        if (hasCubes?.has(key)) {
            if (masked) hiddenMesh = true;
            else visibleMesh = true;
        }
    }
    return groupState(count === 0 ? 'visible' : count === list.length ? 'hidden' : 'partial', visibleMesh, hiddenMesh);
}

export function willShowPart(
    hidden: ReadonlySet<string> | undefined,
    children: ReadonlyMap<string, readonly string[]>,
    name: string,
    includeChildren = true,
    hasCubes?: ReadonlySet<string>,
): boolean {
    if (!hidden?.size) return false;
    if (!includeChildren || !hasCubes || hasCubes.has(name)) return hidden.has(name);
    const state = partVisibilityState(hidden, children, name, hasCubes);
    return state === 'partial' ? hidden.has(name) : state === 'hidden';
}

export function togglePartVisibility(
    hidden: ReadonlySet<string> | undefined,
    children: ReadonlyMap<string, readonly string[]>,
    allNames: Iterable<string>,
    name: string,
    includeChildren = true,
    only = false,
    hasCubes?: ReadonlySet<string>,
): Set<string> {
    if (only) {
        const next = new Set<string>(allNames);
        for (const key of includeChildren ? boneDescendants(children, name) : [name]) next.delete(key);
        return next;
    }
    const next = new Set<string>(hidden);
    if (!includeChildren) {
        if (!next.delete(name)) next.add(name);
        return next;
    }
    const show = willShowPart(next, children, name, true, hasCubes);
    for (const key of boneDescendants(children, name)) {
        if (show) next.delete(key);
        else next.add(key);
    }
    return next;
}
