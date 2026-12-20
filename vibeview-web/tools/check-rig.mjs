// Local diagnostic. No geometry is written out. Supply a source ZIP,
// a source directory (or tree of them), or individual Bedrock geometry JSON.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {unzipSync} from 'fflate';
import {modelJson} from '../src/modelJson.ts';
import {geometry} from '../src/raw.ts';
import {PoseRig} from '../src/poseRig.ts';
import {maxBytes} from '../src/archive.ts';

const seen=new Set();
const counts={player:0,basic:0,other:0,otherBasic:0,anonymousMatches:0,anonymousOtherBasic:0};
const keys=['head','leftShoulder','leftElbow','leftWrist','rightShoulder','rightElbow','rightWrist',
    'leftHip','leftKnee','leftAnkle','rightHip','rightKnee','rightAnkle'];
function inspect(name,bytes){
    const raw=modelJson(new TextDecoder().decode(bytes),name).data;
    const source=raw['minecraft:geometry']?.[0]?.bones;
    if(!source)return;
    const signature=createHash('sha256').update(JSON.stringify(source)).digest('hex');
    if(seen.has(signature))return;
    seen.add(signature);
    const bones=geometry(raw);
    const rig=new PoseRig(bones);
    const index=new Map(bones.map((b,i)=>[b.name,'j'+i]));
    const masked=new PoseRig(bones.map((b,i)=>({...b,name:'j'+i,parent:b.parent?index.get(b.parent):''})));
    const restored=Object.fromEntries(keys.map(k=>[k,bones[Number(masked.mapping[k]?.slice(1))]?.name]));
    const same=rig.human&&masked.human&&keys.every(k=>rig.mapping[k]===restored[k]);
    const player=/[/\\]main\.json$/i.test(name);
    if(player){
        counts.player++;
        if(rig.human)counts.basic++;
        if(same)counts.anonymousMatches++;
    }else{
        counts.other++;
        if(rig.human)counts.otherBasic++;
        if(masked.human)counts.anonymousOtherBasic++;
    }
    assert.equal(rig.hierarchy('full').length,index.size);
    assert.equal(rig.hierarchy('full').length,masked.hierarchy('full').length);
    if(player||rig.human||masked.human)console.log(JSON.stringify({name,full:index.size,
        basic:rig.human?rig.roles.size:0,extended:rig.human?rig.hierarchy('extended').length:0,
        mapping:rig.mapping,uncertain:[...rig.uncertain],anonymous:same?'same head and limbs':masked.human?restored:'full'}));
}
const model=/(?:^|[/\\])models[/\\].+\.json$/i;
for(const path of process.argv.slice(2).map(p=>resolve(p))){
    const file=statSync(path);
    if(file.isDirectory()){
        for(const member of readdirSync(path,{recursive:true})){
            const name=join(path,member);
            if(model.test(name))inspect(name,readFileSync(name));
        }
    }else if(/\.zip$/i.test(path)){
        assert(file.size<=maxBytes,'source ZIP exceeds limit');
        let size=0;
        const files=unzipSync(readFileSync(path),{filter:f=>{
            if(!model.test(f.name))return false;
            size+=f.originalSize;
            assert(size<=maxBytes,'geometry exceeds limit');
            return true;
        }});
        for(const [member,bytes] of Object.entries(files))inspect(path+'/'+member,bytes);
    }else inspect(path,readFileSync(path));
}
assert(seen.size,'Supply a ZIP, directory or geometry JSON');
console.log(JSON.stringify({distinct:seen.size,...counts}));
