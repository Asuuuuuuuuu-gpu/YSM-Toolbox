import {BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,MeshBasicMaterial,Quaternion,Vector3,
    type PerspectiveCamera} from 'three';
import type {Point} from './physics';

// Stagger the shoulder, waist and leg wakes around the silhouette. The
// first four stay visible at walking pace. Offsets are in player heights.
const streams=[
    // across, up, phase, length, bend
    [-.24, .22,.04,1.06, .95], [ .26,-.13,.54,.76, -.65],
    [-.21,-.31,.78, .92, .56], [ .21, .34,.28,.83,-1.00],
    [ .18,-.38,.12, .70, .83], [-.31, .01,.62,1.13,-.82],
    [ .32, .11,.87, .98,1.05], [-.18, .40,.37,.76,-.68],
];
// Pairs drift past one another but never fade out at the same time.
const rates=[1,.92,1.11,.85];
const segments=14,vertices=2*(segments+1),count=streams.length;

// A single indexed mesh, separate from the skeleton, picking and Jolt.
// Capture reuses its static indices and copies only positions and colours.
export class SpeedLines {
    private positions=new BufferAttribute(new Float32Array(count*vertices*3),3).setUsage(DynamicDrawUsage);
    private colors=new BufferAttribute(new Float32Array(count*vertices*4),4).setUsage(DynamicDrawUsage);
    readonly mesh=new Mesh(new BufferGeometry(),new MeshBasicMaterial({
        color:0x000000,vertexColors:true,transparent:true,depthWrite:false,side:DoubleSide,toneMapped:false,
    }));
    private direction=new Vector3();
    private local=new Vector3();
    private inverse=new Quaternion();
    private clock=0;
    private phase=0;
    private strength=0;

    constructor(){
        const indices=[];
        for(let i=0;i<count;i++)for(let j=0;j<segments;j++){
            const k=i*vertices+2*j;
            indices.push(k,k+1,k+2,k+2,k+1,k+3);
        }
        this.mesh.geometry.setIndex(indices);
        this.mesh.geometry.setAttribute('position',this.positions).setAttribute('color',this.colors);
        this.mesh.frustumCulled=false;
        this.mesh.material.forceSinglePass=true;
        this.mesh.visible=false;
    }

    update(velocity:Point,clock:number,center:Vector3,height:number,camera:PerspectiveCamera,viewportHeight:number){
        const {mesh,direction,local}=this;
        const speed=Math.hypot(...velocity);
        const elapsed=clock-this.clock;
        const reset=!mesh.visible || elapsed<0 || elapsed>.25;
        mesh.visible=speed>.1 && Number.isFinite(speed) && height>0 && viewportHeight>0;
        if(!mesh.visible)return;
        // Integrate phase instead of multiplying the entire clock by the
        // latest speed. Reversing briefly shortens the wake without a spin.
        this.clock=clock;
        const blend=reset?1:1-Math.exp(-18*elapsed);
        direction.lerp(local.fromArray(velocity).normalize(),blend);
        this.strength+=(Math.min(1,speed/9)-this.strength)*blend;
        const strength=this.strength;
        this.phase=reset?0:this.phase+elapsed*(.85+strength);
        mesh.position.copy(center);
        mesh.scale.setScalar(height);
        mesh.quaternion.copy(camera.quaternion);
        const {x,y,z}=local.copy(direction).applyQuaternion(this.inverse.copy(camera.quaternion).invert());
        const density=4+4*strength,n=Math.round(density);
        mesh.geometry.setDrawRange(0,6*segments*n);
        // CSS pixels keep the ink fine across zoom levels and display scales.
        const pixel=2*camera.position.distanceTo(center)/(height*viewportHeight*camera.projectionMatrix.elements[5]);
        const halfWidth=Math.min(.006,pixel*(.56+.12*strength));
        const spread=.42*z*z;
        for(let i=0;i<n;i++){
            const [across,up,offset,size,bend]=streams[i];
            const t=(offset+this.phase*rates[i>>1])%1;
            const opacity=(.65+.18*strength)*Math.sin(Math.PI*t)*Math.min(1,density-.5-i);
            const length=size*(.19+.23*strength);
            // Remove the along-track component of the anchor. Only spread
            // the trail when looking nearly along the direction of travel.
            const behind=.11+t*(.20+.12*strength)+x*across+y*up;
            const dx=-x*length+spread*across*size,dy=-y*length+spread*up*size;
            const span=Math.hypot(dx,dy),scale=Math.max(.04,span);
            const nx=-dy/scale,ny=dx/scale;
            for(let j=0;j<=segments;j++){
                const s=j/segments,fade=4*s*(1-s);
                const curl=bend*span*fade*.11*(2*s-1+1.4*up+.5*(t-.5));
                const px=across-x*behind+s*dx+nx*curl;
                const py=up-y*behind+s*dy+ny*curl;
                const pz=-.17-.35*z*(.1+t*.25+s*length);
                const width=halfWidth*(.68+.32*fade);
                const k=i*vertices+2*j;
                this.positions.setXYZ(k,px-nx*width,py-ny*width,pz);
                this.positions.setXYZ(k+1,px+nx*width,py+ny*width,pz);
                this.colors.setXYZW(k,1,1,1,opacity*fade).setXYZW(k+1,1,1,1,opacity*fade);
            }
        }
        this.positions.needsUpdate=this.colors.needsUpdate=true;
    }

    dispose(){
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
