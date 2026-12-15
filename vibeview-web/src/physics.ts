export type Point = readonly [number, number, number];
export interface Motion {
    position: Point;
    velocity: Point;
    delta: Point;
    seconds: number;
}

const zero: Point = [0, 0, 0];
export const rest: Motion = {position:zero, velocity:zero, delta:zero, seconds:1};

// Track the pointer with a short critically damped spring. On release use a slower,
// slightly underdamped spring, retaining the velocity at the instant of release.
export function move(previous:Motion, goal:Point | undefined, seconds:number):Motion {
    if(!Number.isFinite(seconds) || seconds<=0)return previous;
    return spring(previous,goal,Math.min(seconds,.1),goal?64:9,goal?0:7);
}

// Closed form for a damped spring with a constant target over this frame.
export function spring(previous:Motion,goal:Point|undefined,dt:number,decay:number,frequency:number):Motion {
    if(!(dt>0) || (!goal && previous===rest))return previous;
    const envelope=Math.exp(-decay*dt);
    const cos=Math.cos(frequency*dt);
    const sin=frequency?Math.sin(frequency*dt)/frequency:dt;
    const position:[number,number,number]=[0,0,0];
    const velocity:[number,number,number]=[0,0,0];
    const delta:[number,number,number]=[0,0,0];
    for(let axis=0;axis<3;axis++){
        const target=goal?.[axis]??0;
        const offset=previous.position[axis]-target;
        const speed=previous.velocity[axis];
        const next=target+envelope*(offset*cos+(speed+decay*offset)*sin);
        const nextSpeed=envelope*(speed*cos-(decay*speed+(frequency**2+decay**2)*offset)*sin);
        position[axis]=Math.abs(next-target)<1e-6?target:next;
        velocity[axis]=Math.max(-12,Math.min(12,nextSpeed));
        delta[axis]=position[axis]-previous.position[axis];
    }
    if(!goal && Math.hypot(...position)<.00005 && Math.hypot(...velocity)<.001)return rest;
    return {position,velocity,delta,seconds:dt};
}

// Minecraft draws the player with Ry(180° - bodyYaw). The unrotated
// viewport and our Jolt bridge use model-local coordinates. A drag is a
// translation in that space, whereas Molang observes the entity in world
// space. The orbit camera does not participate in this conversion.
export function modelToWorld(point:readonly number[],yaw=0):Point {
    const a=yaw*Math.PI/180,cs=Math.cos(a),sn=Math.sin(a);
    return [-point[0]*cs+point[2]*sn||0,point[1],-point[0]*sn-point[2]*cs||0];
}
export function worldToModel(point:readonly number[],yaw=0):Point {
    return modelToWorld(point,-yaw);
}
export function motionInputs(motion:Motion,yaw=0) {
    const {seconds:time}=motion;
    const position=modelToWorld(motion.position,yaw),delta=modelToWorld(motion.delta,yaw);
    const horizontal=Math.hypot(delta[0],delta[2]);
    // In the player frame this is exactly sin/cos of the relative heading.
    // Divide the local delta directly to keep an orthogonal axis at exact zero.
    const span=Math.hypot(motion.delta[0],motion.delta[2]);
    const values=new Map<string,number>([
        ['query.ground_speed',horizontal/time], ['ysm.ground_speed2',horizontal/time],
        ['query.vertical_speed',delta[1]/time], ['query.yaw_speed',0],
        ['query.body_y_rotation',yaw], ['ysm.head_yaw',0], ['ysm.head_pitch',0],
        ['ysm.input_horizontal',span<1e-4?0:motion.delta[0]/span||0],
        ['ysm.input_vertical',span<1e-4?0:-motion.delta[2]/span||0],
        ['ysm.delta_movement_length',Math.hypot(...delta)/(20*time)],
    ]);
    for(let axis=0;axis<3;axis++){
        values.set(`query.position(${axis})`,position[axis]);
        values.set(`query.position_delta(${axis})`,delta[axis]);
    }
    return values;
}
