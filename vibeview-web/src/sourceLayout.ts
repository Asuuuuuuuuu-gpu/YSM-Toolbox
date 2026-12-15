import type {Target} from './types';

type Raw=Record<string,any>;

interface Definition {id:string;kind:NonNullable<Target['kind']>;spec:Raw;matches:string[]}
export function renderTargets(files:Raw,preview=true){
    const result:Definition[]=[{id:'player',kind:'player',matches:[],spec:files.player}];
    function add(kind:'vehicle'|'projectile',source:Raw|Raw[]|undefined,arrow?:Raw){
        // ModelFilesWarper accepts both ID maps and arrays with a match list.
        // Keep each role in its own namespace, as in RawModelAssembler.
        const rows=Object.entries<Raw>(source??{});
        if(arrow)rows.push(['minecraft:arrow',arrow]);
        rows.forEach(([name,spec],i)=>{
            if(!spec)return;
            const matches:string[]=Array.isArray(spec.match)?spec.match.filter((v:unknown)=>typeof v==='string'):[];
            if(spec===arrow?!spec.match&&preview:!Array.isArray(source))matches.push(name);
            if(!matches.length&&preview)return;
            result.push({id:kind+'/'+String(i).padStart(4,'0'),kind,spec,matches:[...new Set(matches)]});
        });
    }
    add('projectile',files.projectiles,files.arrow);
    add('vehicle',files.vehicles);
    return result;
}

// Mirror LegacyManifestBuilder in memory only. Keep the selected directory
// intact so a subsequent export still contains exactly the original files.
export function legacyManifest(members:ReadonlyMap<string,unknown>,info?:Raw):Raw{
    const groups=['main','arm','fp_arm','extra','tac','carryon','parcool','swem','slashblade','tlm',
        'immersive_melodies','irons_spell_books'];
    const animation:Record<string,string>={};
    for(const group of groups){
        const path=group+'.animation.json';
        if(members.has(path))animation[group]=path;
    }
    const texture=[...members.keys()].filter(path=>/^[^/]+\.png$/i.test(path) && path!=='arrow.png').sort();
    const player={model:{main:'main.json',arm:'arm.json'},animation,texture};
    const hasArrow=members.has('arrow.json');
    if(hasArrow!==members.has('arrow.png'))throw Error('旧版模型缺少 '+(hasArrow?'arrow.png':'arrow.json'));
    const arrow=hasArrow?{match:['arrow'],model:'arrow.json',texture:'arrow.png',
        animation:members.has('arrow.animation.json')?'arrow.animation.json':undefined}:undefined;
    const authors=Array.isArray(info?.authors)?info.authors.map((name:unknown)=>({name})):[];
    const names=Array.isArray(info?.extra_animation_names)?info.extra_animation_names:[];
    return {files:{player,arrow},metadata:info?{name:info.name,tips:info.tips,license:{type:info.license},authors}:undefined,
        properties:{free:!!info?.free,extra_animation:Object.fromEntries(names.map((name:unknown,i:number)=>['extra'+i,name]))}};
}
