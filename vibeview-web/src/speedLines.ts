import {BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,MeshBasicMaterial,Vector3} from 'three';
import type {Point} from './physics';

const count=16;
const streams=Array.from({length:count},(_,i)=>({
    lateral:((i*7%17)/17-.5)*.62,
    vertical:((i*11+3)%17/17-.5)*.86,
    phase:i*.618034%1,
    rate:.85+(i*13%11)/30,
    size:.68+(i*7%13)/24,
}));

// A single, reusable set of tapered strokes in the player's coordinate system.
// They are outside the skeleton and never enter camera fitting, picking or Jolt.
export class SpeedLines {
    private positions=new BufferAttribute(new Float32Array(count*9),3).setUsage(DynamicDrawUsage);
    private colors=new BufferAttribute(new Float32Array(count*12),4).setUsage(DynamicDrawUsage);
    readonly mesh=new Mesh(new BufferGeometry(),new MeshBasicMaterial({
        color:0x529bdb,vertexColors:true,transparent:true,depthWrite:false,side:DoubleSide,toneMapped:false,
    }));
    private direction=new Vector3();
    private side=new Vector3();
    private up=new Vector3();
    private start=new Vector3();
    private end=new Vector3();
    private width=new Vector3();

    constructor(){
        this.mesh.geometry.setAttribute('position',this.positions).setAttribute('color',this.colors);
        this.mesh.frustumCulled=false;
        this.mesh.material.forceSinglePass=true;
    }

    update(velocity:Point,clock:number,center:Vector3,height:number,view:Vector3){
        const {mesh,direction,side,up,start,end,width}=this;
        const speed=Math.hypot(...velocity);
        mesh.visible=speed>.1 && Number.isFinite(speed) && height>0;
        if(!mesh.visible)return;
        const strength=Math.min(1,speed/9);
        const n=Math.round(6+10*strength);
        mesh.position.copy(center);
        mesh.scale.setScalar(height);
        mesh.geometry.setDrawRange(0,3*n);
        direction.fromArray(velocity).normalize();
        side.set(direction.z,0,-direction.x);
        if(side.lengthSq()<1e-6)side.set(1,0,0);
        else side.normalize();
        up.crossVectors(direction,side);
        // Spread the ends a little when looking straight down the direction
        // of travel so the strokes remain legible head-on.
        const fan=.27*Math.abs(view.dot(direction))**3;
        for(let i=0;i<n;i++){
            const {lateral,vertical,phase,rate,size}=streams[i];
            const t=(phase+clock*rate*(1.15+strength*1.6))%1;
            const opacity=(.24+.46*strength)*Math.sin(Math.PI*t);
            start.copy(direction).multiplyScalar(.04-t*(.32+strength*.23))
                .addScaledVector(side,lateral).addScaledVector(up,vertical);
            end.copy(start).addScaledVector(direction,-size*(.095+.2*strength))
                .addScaledVector(side,fan*lateral).addScaledVector(up,fan*vertical);
            width.subVectors(end,start).cross(view).setLength(.0018+.001*strength);
            const j=i*3;
            this.positions.setXYZ(j,start.x-width.x,start.y-width.y,start.z-width.z);
            this.positions.setXYZ(j+1,start.x+width.x,start.y+width.y,start.z+width.z);
            this.positions.setXYZ(j+2,end.x,end.y,end.z);
            this.colors.setXYZW(j,1,1,1,opacity).setXYZW(j+1,1,1,1,opacity).setXYZW(j+2,1,1,1,0);
        }
        this.positions.needsUpdate=this.colors.needsUpdate=true;
    }

    dispose(){
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
