import {applyEquipment,emptyEquipment} from './molangHost.ts';
import {loopTime} from './clock.ts';
import type {Clip} from './types';

// player/main action names follow AnimationRegister in the target YSM version.
export const scenarios = {
    idle:     {label:'站立待机', speed:0, vertical:0, grounded:true},
    walk:     {label:'行走', speed:4.3, vertical:0, grounded:true},
    run:      {label:'疾跑', speed:5.6, vertical:0, grounded:true},
    sneaking: {label:'原地潜行', speed:0, vertical:0, grounded:true},
    sneak:    {label:'潜行移动', speed:1.3, vertical:0, grounded:true},
    jump:     {label:'跳跃', speed:0, vertical:5, grounded:false},
    swim_stand:{label:'水中待机', speed:0, vertical:0, grounded:false},
    swim:     {label:'游泳', speed:2, vertical:0, grounded:false},
    fly:      {label:'创造飞行', speed:5, vertical:0, grounded:false},
    elytra_fly:{label:'鞘翅飞行', speed:12, vertical:-2, grounded:false},
    ladder_up:{label:'向上攀爬', speed:0, vertical:2, grounded:false},
    ladder_stillness:{label:'梯上停留', speed:0, vertical:0, grounded:false},
    ladder_down:{label:'向下攀爬', speed:0, vertical:-2, grounded:false},
    climb:    {label:'匍匐移动',speed:1,vertical:0,grounded:true},
    climbing: {label:'匍匐静止',speed:0,vertical:0,grounded:true},
    riptide:  {label:'激流',speed:10,vertical:3,grounded:false},
    sleep:    {label:'睡眠',speed:0,vertical:0,grounded:true},
    death:    {label:'死亡',speed:0,vertical:0,grounded:true},
} as const;
export type Scenario = keyof typeof scenarios;
export const mainTransitionSeconds=0.1;
export interface Playback {
    mode:'static'|'manual'|'simulation';
    action:string;
    scene:Scenario;
    time:number;
    age:number;
    parallelOffset:number;
    transitionLeft:number;
    playing:boolean;
    speed:number;
    loop:boolean;
}
export const initialPlayback:Playback = {
    mode:'static', action:'', scene:'idle', time:0, age:0, parallelOffset:0, transitionLeft:0, playing:false, speed:1, loop:true,
};

export type PlaybackEvent =
    | {type:'reset'|'pause'}
    | {type:'manual'; action:string; clip?:Clip}
    | {type:'simulate'; scene:Scenario; available:boolean; blend?:boolean}
    | {type:'toggle'; duration:number; effectClock?:boolean}
    | {type:'tick'; duration:number; delta:number; realTime?:boolean}
    | {type:'seek'; time:number}
    | {type:'speed'; speed:number}
    | {type:'loop'; loop:boolean};

export function playback(state:Playback, event:PlaybackEvent):Playback {
    switch(event.type) {
        case 'reset': return {...initialPlayback, speed:state.speed};
        case 'manual':
            if (!event.action || !event.clip) return {...initialPlayback, speed:state.speed};
            return {...initialPlayback, mode:'manual', action:event.action, loop:event.clip.loop, speed:state.speed};
        case 'simulate':
            return {...initialPlayback, mode:'simulation', action:'main/'+event.scene, scene:event.scene,
                playing:event.available, speed:state.speed, age:state.mode==='simulation' ? state.age : 0,
                parallelOffset:state.mode==='simulation'?state.parallelOffset:0,
                transitionLeft:event.blend?mainTransitionSeconds:0};
        case 'pause': return {...state, playing:false};
        case 'toggle': {
            if (state.mode==='static'&&!event.effectClock) return state;
            const restart=state.mode!=='simulation' && !state.playing && !state.loop &&
                event.duration>0 && state.time>=event.duration;
            return {...state, playing:!state.playing, time:restart ? 0 : state.time,
                age:restart ? 0 : state.age};
        }
        case 'seek':
            return {...state, time:event.time, age:state.mode==='simulation' ? state.age : event.time, transitionLeft:0,playing:false,
                parallelOffset:state.mode==='simulation' ? Math.max(-state.age,state.parallelOffset+event.time-state.time) : 0};
        case 'speed': return {...state, speed:event.speed};
        case 'loop': return {...state, loop:event.loop};
        case 'tick': {
            if (!state.playing) return state;
            const delta=Math.max(0,event.delta)*(event.realTime?1:state.speed);
            const transitionDelta=Math.min(delta,state.transitionLeft);
            const transitionLeft=state.transitionLeft-transitionDelta;
            const time=state.time+(delta-transitionDelta);
            if (event.duration>0 && time>=event.duration) {
                if (!state.loop) return {...state, time:event.duration, playing:false,
                    age:state.age+Math.max(0,event.duration-state.time)};
                return {...state, time:loopTime(time,event.duration), age:state.age+delta,transitionLeft};
            }
            return {...state, time, age:state.age+delta,transitionLeft};
        }
    }
}

export function environment(scene:Scenario|null, overrides:ReadonlyMap<string,number>,equipment=emptyEquipment) {
    const values=new Map<string,number>();
    if (scene) {
        const preset=scenarios[scene];
        values.set('query.is_on_ground',Number(preset.grounded));
        values.set('query.is_sneaking',Number(scene==='sneak' || scene==='sneaking'));
        values.set('query.is_in_water',Number(scene==='swim' || scene==='swim_stand'));
        values.set('query.is_swimming',Number(scene==='swim'));
        values.set('query.is_gliding',Number(scene==='elytra_fly'));
        values.set('query.is_sprinting',Number(scene==='run'));
        values.set('query.ground_speed',preset.speed);
        values.set('query.vertical_speed',preset.vertical);
        values.set('query.yaw_speed',0);
        values.set('query.body_y_rotation',0);
        for(let axis=0;axis<3;axis++){
            values.set(`query.position(${axis})`,0);
            values.set(`query.position_delta(${axis})`,0);
        }
        for(const [key,n] of Object.entries({
            is_in_water_or_rain:values.get('query.is_in_water')!,is_riding:0,is_sleeping:+(scene==='sleep'),is_first_person:0,
            is_jumping:+(!preset.grounded && scene!=='fly' && scene!=='elytra_fly' && !values.get('query.is_in_water')),
            is_alive:+(scene!=='death'),hurt_time:0,is_dead:+(scene==='death'),is_on_fire:0,head_x_rotation:0,head_y_rotation:0,body_x_rotation:0,
            modified_distance_moved:0,time_stamp:0,time_of_day:.25,delta_time:0,
        }))values.set('query.'+key,n);
        for(const [key,n] of Object.entries({
            is_player:1,head_yaw:0,head_pitch:0,input_horizontal:0,food_level:20,ground_speed2:preset.speed,
            rendering_in_inventory:0,rendering_in_paperdoll:0,person_view:1,eye_in_water:+(scene==='swim'),
            delta_movement_length:Math.hypot(preset.speed,preset.vertical)/20,
        }))values.set('ysm.'+key,n);
        applyEquipment(values,equipment);
        for(const control of ['playing_extra_animation','attacked','death','climb','climbing','riptide','sleep'])
            values.set('ctrl.'+control,0);
        values.set('ysm.input_vertical',Number(preset.speed>0));
        values.set('query.health',scene==='death'?0:20);
        values.set('query.max_health',20);
        for(const name of Object.keys(scenarios))values.set('ctrl.'+name,Number(scene===name));
    }
    for (const [name,value] of overrides) values.set(name,value);
    return values;
}
