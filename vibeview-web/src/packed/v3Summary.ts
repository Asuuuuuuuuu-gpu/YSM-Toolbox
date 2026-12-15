import type {V3Assets} from './v3Records.ts';
import {animationGroups} from './versions.ts';

const clean=(s:string)=>s.replace(/\u00a7./gu,'').replace(/[\r\n]/g,' ').trim();

// The historical text section lists the SHA-256 of each original source.
// Generate it from the exact references that were serialized into the payload.
export function summaryOf({info,player,entities,common,exported}:V3Assets){
    const {metadata:m,properties:p}=info;
    const read=(bytes:Uint8Array)=>new TextDecoder().decode(bytes);
    const out=['','----------------------- [ Metadata ] -----------------------',''];
    function item(tag:string,label:string,data:{hash:Uint8Array},indent='    '){
        const key=clean(label);
        out.push(indent+'<'+tag+'> '+(key?key+' ':'')+read(data.hash));
    }
    function texture(t:NonNullable<V3Assets['player']>['textures'][number][1],key:string){
        item('texture',key,t.uv);
        for(const [id,component] of t.pbr)item('texture',key+(id===1?'/normal':'/specular'),component);
    }
    if(m){
        out.push('<name> '+clean(m.name));
        for(const a of m.authors)out.push('<author> '+clean(a.name));
        out.push('<license> '+clean(m.license));
    }
    out.push('<free> '+p.free,'<hash> '+read(info.hash),'');
    if(m?.tips.trim())out.push('------------------------- [ Tips ] -------------------------','',m.tips,'');
    if(exported)out.push('------------------------ [ Export ] ------------------------','',
        '<rand> '+exported.random,'<time> '+exported.timestamp,'');
    out.push('-------------------- [ Source SHA-256 ] --------------------','');
    if(player){
        out.push('<player-model> ');
        for(const [id,data] of [...player.geometry].sort(([a],[b])=>a-b))item(id===1?'model-main':'model-arm','',data);
        for(const [k,a] of player.animations)item('animation-'+animationGroups[k],'',a);
        for(const [k,c] of player.controllers)item('animation-controller',k,c);
        for(const [k,t] of player.textures)texture(t,k);
        out.push('');
    }
    for(const kind of ['projectile','vehicle'] as const){
        for(const t of entities[kind==='vehicle'?'vehicles':'projectiles']){
            for(const key of t.match.length?t.match:['']){
                out.push('<'+kind+'-model> '+clean(key.replace(/^minecraft:/,'')));
                item('model','',t.geometry);
                if(t.animation)item('animation','',t.animation);
                if(t.controller)item('controller','',t.controller);
                texture(t.texture,'');
                out.push('');
            }
        }
    }
    for(const kind of ['sound','function','language'] as const)
        for(const [k,v] of common[(kind+'s') as keyof typeof common])item(kind,k,v,'');
    out.push('','-------------------- [ Codec Version ] --------------------','','<format> 32','<crypto> 3','',
        '------------------------------------------------------------','','');
    return out.join('\n');
}
