import {mainTransitionSeconds,scenarios,type Scenario} from './playback.ts';
import {spring,worldToModel,type Motion,type Point} from './physics.ts';

export type Medium='ground'|'water'|'air'|'glide'|'crawl';
export type Key='KeyW'|'KeyA'|'KeyS'|'KeyD'|'ShiftLeft'|'ShiftRight'|'Space';
export type Stick=readonly [right:number,forward:number];
export type ControlEvent={type:'control'} & ({keys:readonly Key[]}|{stick:Stick}|{medium:Medium}|{sprint:boolean}|{reset:true});
export interface Driver {
    medium:Medium;
    sprint:boolean;
    keys:readonly Key[];
    stick?:Stick;
    manual:boolean;
    jumped?:number;
    boost?:number;
}
export const stationary:Driver={medium:'ground',sprint:false,keys:[],manual:false};
export function preset(scene:Scenario,age:number,boost=0):Driver{
    const medium=scene==='fly'?'air':scene==='elytra_fly'?'glide':scene==='swim'||scene==='swim_stand'?'water':
        scene==='climb'||scene==='climbing'?'crawl':'ground';
    return {medium,sprint:scene==='run',manual:false,keys:[],jumped:scene==='jump'?age:undefined,boost};
}
export function input(previous:Driver,event:ControlEvent,age:number,boost=0):Driver{
    if('reset' in event)return stationary;
    if('medium' in event){
        // Cycle from the actual state, including after a preset or tab change.
        // There is no double-click timer and the keyboard repeat is filtered by the pad.
        const medium=event.medium==='air'
            ?previous.medium==='air'?'glide':previous.medium==='glide'?'ground':'air'
            :event.medium===previous.medium?'ground':event.medium;
        return {...previous,medium,manual:true,jumped:undefined,sprint:medium!=='crawl' && previous.sprint};
    }
    if('sprint' in event)return {...previous,sprint:event.sprint,manual:true,
        medium:event.sprint && previous.medium==='crawl'?'ground':previous.medium};
    if('stick' in event){
        const [right,forward]=event.stick;
        const length=Math.hypot(right,forward);
        if(!Number.isFinite(length)||!length)return previous.stick?{...previous,stick:undefined}:previous;
        const limit=Math.max(1,length);
        const stick:Stick=[right/limit,forward/limit];
        if(previous.stick?.[0]===stick[0] && previous.stick[1]===stick[1])return previous;
        return {...previous,stick,manual:true};
    }
    const {keys}=event;
    if(previous.keys.length===keys.length && keys.every(k=>previous.keys.includes(k)))return previous;
    const rising=keys.includes('Space') && !previous.keys.includes('Space');
    const stand=previous.medium==='crawl' && (rising || keys.some(k=>k.startsWith('Shift')&&!previous.keys.includes(k)));
    const medium=stand?'ground':previous.medium;
    const jump=rising && medium==='ground' && previous.jumped===undefined;
    return {...previous,keys,medium,manual:true,jumped:jump?age:previous.jumped,boost:jump?boost:previous.boost};
}

// Interpolate between the positions reached on successive 20 Hz game ticks.
// Re-evaluation from the takeoff time avoids accumulating per-frame error.
function flight(age:number,boost=0,slow=false){
    let speed=.42+.1*Math.min(255,Math.max(0,boost)),height=0;
    const tick=Math.max(0,age*20);
    let jump:{height:number;velocity:number}|null=null;
    for(let i=0;i<2048;i++){
        const next=height+speed;
        if(!jump && i+1>tick){
            const y=height+speed*(tick-i);
            if(y>0 || speed>=0)jump={height:Math.max(0,y),velocity:20*speed};
        }
        // Look ahead only through the exit blend. The same interpolated
        // zero crossing handles boosted jumps, slow falling and late frames.
        if(next<=0)return {jump,landingIn:(i-height/speed-tick)/20};
        if(i+1>=tick+mainTransitionSeconds*20)break;
        height=next;
        speed=(speed-(slow && speed<0?.01:.08))*.98;
    }
    return {jump,landingIn:Infinity};
}
export function jumpAt(age:number,boost=0,slow=false){
    return flight(age,boost,slow).jump;
}
export function drive(input:Driver,scene:Scenario,age:number,slow=false){
    let driver=input;
    const {jump,landingIn}=driver.jumped===undefined?{jump:null,landingIn:Infinity}:flight(age-driver.jumped,driver.boost,slow);
    const landed=driver.jumped!==undefined && !jump;
    if(landed){
        driver={...driver,jumped:undefined};
        scene='idle';
    }
    const pressed=(key:Key)=>Number(driver.keys.includes(key));
    // Local X points left. Sum independent controls before capping the combined input.
    const x=pressed('KeyA')-pressed('KeyD')-(driver.stick?.[0]??0);
    const glide=driver.medium==='glide';
    const forward=pressed('KeyW')-pressed('KeyS')+(driver.stick?.[1]??0);
    const z=glide && !forward && !x?1:forward;
    const sneak=!!(pressed('ShiftLeft')||pressed('ShiftRight'));
    const y=pressed('Space')-Number(sneak);
    const moving=x!==0||z!==0;
    const ground:Scenario=sneak?moving?'sneak':'sneaking':moving?driver.sprint?'run':'walk':'idle';
    if(driver.manual){
        if(driver.medium==='air')scene='fly';
        else if(glide)scene='elytra_fly';
        else if(driver.medium==='water')scene=moving?'swim':'swim_stand';
        else if(driver.medium==='crawl')scene=moving?'climb':'climbing';
        else scene=jump?'jump':ground;
    }
    const config=scenarios[scene];
    // Keep the analog magnitude in both Molang axes and ground speed. The
    // integrator normalizes only the direction when computing world velocity.
    const length=Math.hypot(x,z),limit=Math.max(1,length);
    const fullSpeed=driver.medium==='ground'?scenarios[ground].speed:config.speed*(driver.sprint?1.5:1);
    const speed=glide?scenarios.elytra_fly.speed:driver.manual?Math.min(1,length)*fullSpeed:config.speed;
    const vertical=jump?.velocity??(glide?config.vertical+y*5:
        driver.manual?y*(driver.medium==='water'?2:driver.medium==='air'?5:0):config.vertical);
    return {scene,driver,jump,landed,landingIn,speed,vertical,side:driver.manual?x/limit:0,
        forward:driver.manual?z/limit:+(speed>0),sneak:driver.manual&&sneak&&driver.medium==='ground',
        sprint:driver.manual && driver.sprint && moving && !(sneak&&driver.medium==='ground')};
}

export function integrate(frame:ReturnType<typeof drive>,previous:readonly number[],distance:number,dt:number,
    values:Map<string,number>,overrides:ReadonlyMap<string,number>,speedFactor=1){
    const yaw=(overrides.get('query.body_y_rotation')??0)*Math.PI/180;
    const speed=overrides.get('query.ground_speed')??frame.speed*speedFactor;
    const y=overrides.get('query.vertical_speed')??frame.vertical;
    const side=-(overrides.get('ysm.input_horizontal')??-frame.side);
    const forward=overrides.get('ysm.input_vertical')??frame.forward;
    const dir=Math.hypot(side,forward)||1;
    const vx=speed*(side*Math.cos(yaw)-forward*Math.sin(yaw))/dir;
    const vz=speed*(side*Math.sin(yaw)+forward*Math.cos(yaw))/dir;
    const vy=frame.jump || frame.landed?dt>0?((frame.jump?.height??0)-previous[1])/dt:y:y;
    const velocity:Point=[vx,vy,vz];
    const position=previous.map((v,i)=>v+dt*velocity[i]);
    if(frame.jump || frame.landed)position[1]=frame.jump?.height??0;
    else if(scenarios[frame.scene].grounded && !overrides.has('query.vertical_speed'))position[1]=0;
    for(let i=0;i<3;i++){
        values.set('query.position('+i+')',position[i]);
        values.set('query.position_delta('+i+')',dt>0?position[i]-previous[i]:0);
    }
    const traveled=distance+Math.hypot(vx,vz)*dt;
    values.set('query.modified_distance_moved',traveled).set('query.ground_speed',speed)
        .set('ysm.ground_speed2',Math.hypot(vx,vz)).set('query.vertical_speed',vy)
        .set('ysm.input_horizontal',-side||0).set('ysm.input_vertical',forward)
        .set('ysm.delta_movement_length',Math.hypot(...velocity)/20);
    if(frame.driver.manual)values.set('query.is_sprinting',+frame.sprint).set('query.is_sneaking',+frame.sneak);
    if(frame.jump || frame.landed)values.set('query.is_jumping',+!!frame.jump).set('query.is_on_ground',+!frame.jump);
    return {position,velocity,distance:traveled};
}

// Viewport offsets are fractions of the fitted player height, not world positions.
// Never feed the spring or its return stroke into Molang, distance or Jolt.
interface Travel {tether:Motion;offset:Point}
export function travelOffset(previous:Travel,frame:ReturnType<typeof drive>,velocity:Point,yaw:number,dt:number):Travel{
    const [x,y,z]=worldToModel(velocity,yaw);
    const horizontal=Math.hypot(x,z);
    const air=frame.driver.medium==='air' || frame.scene==='elytra_fly' || frame.scene==='riptide';
    const water=frame.driver.medium==='water';
    const running=frame.sprint || frame.scene==='run';
    const reach=air ? .21 : water ? .105 : running ? .16 : .095;
    const speed=air?scenarios.fly.speed:water?scenarios.swim.speed:running?scenarios.run.speed:scenarios.walk.speed;
    const scale=horizontal>0?reach*Math.min(1.12,horizontal/speed)/horizontal:0;
    // Hover is a visual baseline only. A stationary player must still report zero vertical speed.
    const hover=frame.driver.medium==='air' ? .09 : frame.driver.medium==='glide' ? .13 : 0;
    const verticalReach=hover ? (y<0 ? .095 : .055) : y<0 ? .065 : air ? .12 : .095;
    const climb=frame.jump || frame.landed?0:hover+Math.tanh(y/3)*verticalReach;
    const moving=horizontal>0 || climb!==0;
    // If the player switches to flight mid-jump, keep the current height
    // and let it settle rather than snapping back to the floor.
    const start=!frame.jump && !frame.landed && previous.offset[1]!==previous.tether.position[1]
        ?{...previous.tether,position:previous.offset}:previous.tether;
    const tether=spring(start,moving?[x*scale,climb,z*scale]:undefined,dt,11,9);
    // Sample height directly. A second spring on the jump would delay the
    // apex and leave the feet hanging in mid-air after the landing tick.
    const height=frame.jump?.height??0;
    if(!height)return {tether,offset:tether.position};
    const edge=Math.min(1,height/.4);
    const lift=.22*Math.tanh(height*edge*(2-edge)/1.15);
    const [dx,dy,dz]=tether.position;
    return {tether,offset:[dx,dy+lift,dz]};
}
