import {BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,MeshBasicMaterial,Vector3} from 'three';
import type {Point} from './physics';

// Keep the first four clear of the torso even when travelling straight
// towards the camera. Opposite phases leave a readable pair at low speed.
const streams=[
    [-.28,.24,.04,1], [.26,-.12,.54,.85], [-.24,-.31,.78,.92], [.31,.33,.28,.81],
    [.23,-.39,.12,.75], [-.34,.02,.62,1.07], [.35,.1,.87,.9], [-.21,.41,.37,.84],
];
const count=streams.length;

// A single, reusable set of tapered strokes in the player's coordinate system.
// They are outside the skeleton and never enter camera fitting, picking or Jolt.
export class SpeedLines {
    private positions=new BufferAttribute(new Float32Array(count*9),3).setUsage(DynamicDrawUsage);
    private colors=new BufferAttribute(new Float32Array(count*12),4).setUsage(DynamicDrawUsage);
    readonly mesh=new Mesh(new BufferGeometry(),new MeshBasicMaterial({
        color:0x3086ef,vertexColors:true,transparent:true,depthWrite:false,side:DoubleSide,toneMapped:false,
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
        const n=Math.round(4+4*strength);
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
        const fan=.50*Math.abs(view.dot(direction))**3;
        for(let i=0;i<n;i++){
            const [lateral,vertical,phase,size]=streams[i];
            const t=(phase+clock*(1.15+strength*1.6))%1;
            const opacity=(.76+.22*strength)*Math.sqrt(Math.sin(Math.PI*t));
            start.copy(direction).multiplyScalar(-.02-t*(.32+strength*.23))
                .addScaledVector(side,lateral).addScaledVector(up,vertical);
            end.copy(start).addScaledVector(direction,-size*(.14+.22*strength))
                .addScaledVector(side,fan*lateral).addScaledVector(up,fan*vertical);
            width.subVectors(end,start).cross(view).setLength(.0036+.0016*strength);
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
