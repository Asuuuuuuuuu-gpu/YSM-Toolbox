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

// The native baker checks each of the six face normals against the
// cube's center. A reversed surface takes the shell path even if the
// other five faces have the usual winding. Flat sheets stay separate.
export function cubeWinding(cube: Cube): 'outward' | 'inward' | 'open' {
    const {pi,pos}=cube;
    if(pi.length!==24)return 'open';
    const center=new Vector3(),a=new Vector3(),b=new Vector3(),c=new Vector3(),face=new Vector3();
    for(const index of pi)center.add(a.fromArray(pos,3*index));
    center.multiplyScalar(1/24);
    let closed=true;
    for(let i=0;i<24;i+=4){
        a.fromArray(pos,3*pi[i]);
        b.fromArray(pos,3*pi[i+1]);
        c.fromArray(pos,3*pi[i+2]);
        face.fromArray(pos,3*pi[i+3]).add(a).add(b).add(c).multiplyScalar(.25).sub(center);
        const normal=b.sub(a).cross(c.sub(a));
        const facing=normal.dot(face);
        // Ignore round-off on rotated, zero-thickness rectangles.
        if(face.lengthSq()>1e-12 && facing < -1e-12*normal.length())return 'inward';
        if(!(facing>0))closed=false;
    }
    return closed?'outward':'open';
}

// A collapsed side of a zero-thickness box has no rasterizable triangles.
// Keep both broad faces, which may have different UVs on the front and back.
export function collapsedQuad({pi,pos}:Cube,offset:number){
    const same=(a:number,b:number)=>pos[a]===pos[b] && pos[a+1]===pos[b+1] && pos[a+2]===pos[b+2];
    const a=pi[offset]*3,b=pi[offset+1]*3,c=pi[offset+2]*3,d=pi[offset+3]*3;
    return (same(a,b)&&same(c,d)) || (same(a,d)&&same(b,c));
}

export function cubeSurface(cube:Cube,textures:readonly FaceTexture[],force:boolean){
    const winding=cubeWinding(cube);
    const solid=textures.length===6 && textures.every(face=>face.alpha==='opaque');
    return {
        shell:winding==='inward',
        cull:winding==='inward' || solid || (force && textures.length===6),
        join:solid && winding==='outward',
    };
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
