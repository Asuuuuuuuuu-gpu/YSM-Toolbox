import {feedback} from './feedback.ts';
import {catalogBodyYaw} from './catalogCamera.ts';
import {copyInputs,overlay} from './molangHost.ts';
import type {ScriptContext} from './controller.ts';
import {emptySimulation,stepSimulation} from './scheduler.ts';
import {previewKey} from './modelDefaults.ts';
import {environment} from './playback.ts';
import type {Target} from './types';
import type {CSSProperties} from 'react';

const colors=['#000000','#0000aa','#00aa00','#00aaaa','#aa0000','#aa00aa','#ffaa00','#aaaaaa',
    '#555555','#5555ff','#55ff55','#55ffff','#ff5555','#ff55ff','#ffff55','#ffffff'];

// Minecraft formatting belongs to the nameplate, outside the text measured
// for wrapping. The same plain name is used for tooltips and button labels.
export function catalogLabel(name:string){
    const chunks=name.split(/\u00a7([0-9a-fk-or])/i);
    const parts:{text:string;style:CSSProperties}[]=[];
    let style:CSSProperties={};
    for(let i=0;i<chunks.length;i+=2){
        const code=chunks[i-1]?.toLowerCase();
        if(code==='r')style={};
        else if(code==='l')style={...style,fontWeight:700};
        else if(code==='o')style={...style,fontStyle:'italic'};
        else if(code==='n'||code==='m'){
            const line=code==='n'?'underline':'line-through';
            const previous=style.textDecorationLine||'';
            if(!previous.includes(line))style={...style,textDecorationLine:(previous+' '+line).trim()};
        }else if(code && code!=='k')style={color:colors[parseInt(code,16)]};
        if(chunks[i])parts.push({text:chunks[i],style});
    }
    return {text:parts.map(part=>part.text).join(''),parts};
}

export function catalogActions(target:Target,animation?:string){
    return {
        base:previewKey(target,animation||'idle',true),
        hover:previewKey(target,'hover'),
        fade:previewKey(target,'hover_fadeout'),
        focus:previewKey(target,'focus'),
    };
}

// Equivalent to the catalog's cap, gui_hover and gui_focus controllers.
// Each card owns its clock, variables and responses, independent of the viewer.
export class CatalogPreview {
    private readonly context:ScriptContext={
        feedback:feedback(),inputs:environment('idle',new Map()),variables:new Map(),overrides:new Map(),dynamics:new Map(),
    };
    private age=0;
    private frame=emptySimulation();
    private hovered=false;
    private leave=-Infinity;
    private readonly target:Target;
    private readonly actions:ReturnType<typeof catalogActions>;
    constructor(target:Target,actions:ReturnType<typeof catalogActions>,disableRotation=false){
        this.target=target;
        this.actions=actions;
        this.context.inputs.set('ctrl.idle',0).set('ysm.rendering_in_inventory',1).set('ysm.rendering_in_paperdoll',0)
            .set('ysm.person_view',2).set('ysm.head_yaw',0).set('ysm.head_pitch',0)
            .set('query.body_y_rotation',catalogBodyYaw(disableRotation)).set('query.is_first_person',0);
    }

    sample(delta:number,hovered:boolean,focused:boolean,holdFade=false){
        const {inputs,variables,dynamics}=this.context;
        this.age+=Math.max(0,delta);
        inputs.set('query.life_time',this.age).set('query.time_stamp',this.age*20);
        if(this.hovered && !hovered)this.leave=this.age;
        this.hovered=hovered;
        const {base,fade,hover,focus}=this.actions;
        const fading=fade && Number.isFinite(this.leave) && (holdFade || this.age-this.leave<this.target.animations[fade].duration);
        const hovering=hovered?hover:fading?fade:'';
        const focusing=focused?focus:'';
        this.frame=stepSimulation({target:this.target,context:this.context,clock:this.age,previous:this.frame,
            action:'',gui:{base,fade,hover:hovering,focus:focusing,holdFade}});
        const values=Object.assign(overlay(copyInputs(inputs),new Map(variables)),{responses:dynamics});
        return {tints:this.context.feedback!.tints,layers:this.frame.layers,pose:this.frame.pose,time:this.age,age:this.age,values,
            hover:hovering||undefined,focus:focusing||undefined};
    }
}
