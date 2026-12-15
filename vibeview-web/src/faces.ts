import {Vector3} from 'three';
import type {Cube} from './types';

export type UvBounds = readonly [number, number, number, number];
export interface FaceTexture {
    alpha: 'opaque' | 'empty' | 'mixed';
    bounds: UvBounds;
}
export type InspectTexture = (cube: Cube, offset: number) => FaceTexture;
export const fullUv: UvBounds = [0, 0, 1, 1];

/** Classify the UV rectangle conservatively against the currently selected skin. */
export function inspectTexture(image: HTMLImageElement): InspectTexture | undefined {
    const {naturalWidth: width, naturalHeight: height} = image;
    if (!width || !height) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) return undefined;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const cache = new Map<string, FaceTexture>();
    return (cube, offset) => {
        let minU = 1, maxU = 0, minV = 1, maxV = 0;
        for (let i = offset; i < offset + 4; i++) {
            const uv = cube.ui[i] * 2;
            minU = Math.min(minU, cube.uv[uv]); maxU = Math.max(maxU, cube.uv[uv]);
            minV = Math.min(minV, cube.uv[uv + 1]); maxV = Math.max(maxV, cube.uv[uv + 1]);
        }
        if (!(minU >= 0 && minV >= 0 && maxU <= 1 && maxV <= 1)) {
            return {alpha: 'mixed', bounds: fullUv};
        }
        const x0 = Math.max(0, Math.min(width - 1, Math.floor(minU * width + 1e-4)));
        const y0 = Math.max(0, Math.min(height - 1, Math.floor(minV * height + 1e-4)));
        const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(maxU * width - 1e-4)));
        const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(maxV * height - 1e-4)));
        const key = [x0, y0, x1, y1].join('/');
        const found = cache.get(key);
        if (found) return found;
        const alpha = pixels[(y0 * width + x0) * 4 + 3];
        let coverage: FaceTexture['alpha'] = alpha === 0 ? 'empty' : alpha === 255 ? 'opaque' : 'mixed';
        scan: for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                if (pixels[(y * width + x) * 4 + 3] !== alpha) {
                    coverage = 'mixed';
                    break scan;
                }
            }
        }
        // Clamp the interpolated sample inside the tile, including when MSAA
        // covers a pixel whose center lies just outside a thin quad.
        const result: FaceTexture = {
            alpha: coverage,
            bounds: [(x0 + .5) / width, 1 - (y1 - .5) / height, (x1 - .5) / width, 1 - (y0 + .5) / height],
        };
        cache.set(key, result);
        return result;
    };
}

/**
 * Complete cubes have a closed six-quad surface and consistent winding.
 * An inward shell already has reversed indices. Its front-facing triangles
 * are the far side of the shell as seen from outside.
 */
export function cubeWinding(cube: Cube): 'outward' | 'inward' | 'open' {
    if (cube.pi.length !== 24 || new Set(cube.pi).size !== 8) return 'open';
    const edges = new Map<string, number>();
    const center = new Vector3();
    for (const index of new Set(cube.pi)) center.add(new Vector3().fromArray(cube.pos, 3 * index));
    center.multiplyScalar(1 / 8);
    let outward = true, inward = true;
    for (let face = 0; face < cube.pi.length; face += 4) {
        const ids = cube.pi.slice(face, face + 4);
        if (new Set(ids).size !== 4) return 'open';
        for (let i = 0; i < 4; i++) {
            const a = ids[i], b = ids[(i + 1) % 4];
            const key = a < b ? a + '/' + b : b + '/' + a;
            edges.set(key, (edges.get(key) ?? 0) + 1);
        }
        const [a, b, c, d] = ids.map(i => new Vector3().fromArray(cube.pos, 3 * i));
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        const relativeCenter = a.clone().add(b).add(c).add(d).multiplyScalar(.25).sub(center);
        const facing = normal.dot(relativeCenter);
        outward &&= facing > 0;
        inward &&= facing < 0;
    }
    if (edges.size !== 12 || [...edges.values()].some(n => n !== 2)) return 'open';
    return outward ? 'outward' : inward ? 'inward' : 'open';
}

export interface JoinedFace {
    cube: Cube;
    offset: number;
}

/** Only remove exactly matching opposite faces on the same rigid, opaque bone. */
export function sharedInteriorFaces(faces: JoinedFace[], pivot: Vector3): Set<JoinedFace> {
    const positions = new Map<string, {face: JoinedFace; forward: boolean}[]>();
    for (const face of faces) {
        const {cube, offset} = face;
        const keys = cube.pi.slice(offset, offset + 4).map(i => [
            Math.fround(cube.pos[i * 3] - pivot.x),
            Math.fround(cube.pos[i * 3 + 1] - pivot.y),
            Math.fround(cube.pos[i * 3 + 2] - pivot.z),
        ].join(','));
        const sorted = [...keys].sort();
        const first = keys.indexOf(sorted[0]);
        const forward = keys[(first + 1) % 4] < keys[(first + 3) % 4];
        const key = sorted.join('/');
        const entry = {face, forward};
        const existing = positions.get(key);
        if (existing) existing.push(entry);
        else positions.set(key, [entry]);
    }
    const interior = new Set<JoinedFace>();
    for (const group of positions.values()) {
        if (group.length === 2 && group[0].forward !== group[1].forward) {
            interior.add(group[0].face);
            interior.add(group[1].face);
        }
    }
    return interior;
}
