export interface HeadAngles { yaw:number; pitch:number }
export interface Look extends HeadAngles { speed:number }
export const centerLook:Look={yaw:0,pitch:0,speed:0};
export const lookLimit={yaw:85,pitch:50};

// GeoLocatorType.getByBoneName strips trailing digits, preserving case.
export const isHead=(name:string)=>/^Head\p{Nd}*$/u.test(name);
const clamp=(value:number,limit:number)=>Number.isFinite(value)?Math.max(-limit,Math.min(limit,value)):0;

// The pointer and the animated neck pivot use normalized device coordinates.
// Keep some room on either side when the user zooms past the head.
function deflection(cursor:number,pivot:number){
    const origin=clamp(pivot,.6);
    const span=cursor>=origin?1-origin:1+origin;
    return clamp((cursor-origin)/(.92*span),1);
}

export function pointerAngles(x:number,y:number,neckX=0,neckY=0,behind=false):HeadAngles {
    return {yaw:deflection(x,neckX)*lookLimit.yaw*(behind?-1:1)||0,pitch:deflection(y,neckY)*lookLimit.pitch};
}

export function advanceLook(previous:Look,target:HeadAngles|undefined,dt:number):Look {
    if(!(dt>0))return previous;
    if(!target && previous===centerLook)return previous;
    const weight=-Math.expm1(-dt/.075);
    function approach(from:number,to:number){
        const value=from+(to-from)*weight;
        return Math.abs(value-to)<.015?to:value;
    }
    const yaw=approach(previous.yaw,clamp(target?.yaw??0,lookLimit.yaw));
    const pitch=approach(previous.pitch,clamp(target?.pitch??0,lookLimit.pitch));
    // Minecraft's absolute view yaw increases in the opposite direction to netHeadYaw.
    const speed=(previous.yaw-yaw)/dt;
    return yaw || pitch || speed?{yaw,pitch,speed}:centerLook;
}

export function writeLook(inputs:Map<string,number>,overrides:ReadonlyMap<string,number>,look:Look,player:boolean){
    const yaw=overrides.get('ysm.head_yaw')??overrides.get('query.head_x_rotation')??look.yaw;
    const pitch=overrides.get('ysm.head_pitch')??overrides.get('query.head_y_rotation')??look.pitch;
    // The original mod names these axes by pointer motion, not by rotation axis.
    if(player || overrides.has('ysm.head_yaw') || overrides.has('query.head_x_rotation'))
        inputs.set('ysm.head_yaw',yaw).set('query.head_x_rotation',yaw);
    if(player || overrides.has('ysm.head_pitch') || overrides.has('query.head_y_rotation'))
        inputs.set('ysm.head_pitch',pitch).set('query.head_y_rotation',pitch);
    if(!player)return;
    const body=overrides.get('query.body_y_rotation')??inputs.get('query.body_y_rotation')??0;
    inputs.set('query.eye_target_y_rotation',body-yaw).set('query.eye_target_x_rotation',-pitch||0)
        .set('query.body_x_rotation',-pitch||0).set('query.yaw_speed',yaw===look.yaw?look.speed:0);
}
