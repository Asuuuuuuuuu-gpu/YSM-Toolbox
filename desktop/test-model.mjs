// Round-trip a physics source through the installed package. Keep exports in memory.
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {basename} from 'node:path';
import {options,temp} from '../tools/project.mjs';
import {pixel,withPreview} from '../vibeview-web/tools/preview.mjs';
import {maxBytes,modelFormat} from '../vibeview-web/src/archive.ts';
import {packageSource} from '../vibeview-web/src/exportModel.ts';
import {openFile} from '../vibeview-web/src/raw.ts';
import {writeLegacyArchive} from '../vibeview-web/src/legacyWriter.ts';
import {compareReaders} from '../vibeview-web/tools/reader-parity.mjs';

const args=options(['package'],['expect-mxc-physics','check-v3','compare-readers'],['model']);
if(args.package)process.env.YSM_TEST_PACKAGE=realpathSync(args.package);
if(statSync(args.model).size>maxBytes)throw Error('测试文件超过 256 MiB');
const {source}=await openFile(new File([readFileSync(args.model)],basename(args.model)));
if(!source?.files.has('ysm.json'))throw Error('请使用只包含一个 ysm.json 的物理测试 ZIP');
const upload=await packageSource(source,new Blob([pixel],{type:'image/png'}));

async function physics(call,player){
    const bones=player.geometry.main.map(({name,parent,pivot,rotation})=>({name,parent,pivot,rotation}));
    const {json,compiled}=player.physics;
    const world=await (await call('physics/open',JSON.stringify({bones,json,compiled}))).json();
    try{
        assert(world.dynamic.length>0);
        const frame=new Float32Array(5+14*world.names.length);
        for(let i=5;i<frame.length;i+=14)frame.fill(1,i+6,i+9);
        frame[0]=1/60;
        for(let i=0;i<8;i++){
            frame[1]=i*.02;
            const output=new Float32Array(await (await call('physics/step/'+world.id,frame)).arrayBuffer());
            assert.equal(output.length,world.dynamic.length*7);
            assert(output.every(Number.isFinite));
        }
        console.log('Jolt',world.dynamic.length,'根动态骨骼',world.bodies,'个刚体',world.joints,'个关节，8 帧通过');
    }finally{await call('physics/close/'+world.id)}
}

await withPreview(async(call,url)=>{
    const formats=['ysm-v1','ysm-v2','mxc'];
    let confirmation;
    if(args['check-v3']){
        const review=await (await call('export/check',upload)).json();
        assert.equal(review.mxc.issues.length,0);
        assert.deepEqual(review.v3.issues.map(i=>i.code),['physics'],'仅允许在 v3 内存副本中舍弃 Jolt');
        assert.match(review.v3.confirmation,/^[a-f0-9]{64}$/);
        confirmation=review.v3.confirmation;
        formats.push('ysm-v3');
    }
    for(const format of formats){
        const reference=await call('export/'+format,upload,format==='ysm-v3'?confirmation:undefined);
        const packed=Buffer.from(await reference.arrayBuffer());
        assert.equal(modelFormat(packed),format);
        const parsed=await (await call('normalize',packed)).json();
        const player=parsed.targets.find(t=>t.id==='player');
        const count=Object.keys(player.animations).length;
        assert(player.geometry.main.length && count);
        console.log(format,packed.length,'字节',player.geometry.main.length,'根骨骼',count,'个动作');
        if(format==='ysm-v3'){
            assert(!player.physics && parsed.originVersion);
            assert.equal(parsed.legacyInnerVersion,32);
            const end=packed.indexOf(0);
            assert(end>=8 && packed.readUInt32LE(end+1)===3);
            const header=packed.toString('utf8',0,end);
            for(const field of ['model','animation'])assert.match(header,new RegExp('<'+field+'-main> [a-f0-9]{64}'));
        }else if(player.physics?.json || player.physics?.compiled)await physics(call,player);
        else if(format!=='mxc' || args['expect-mxc-physics'])throw Error(format+' 未检测到物理定义');
        else console.warn('此构建的 MXC 未检测到物理定义');
        if(args['compare-readers'] && ['ysm-v1','ysm-v2'].includes(format)){
            const local=await compareReaders(call,packed,parsed);
            await physics(call,local.targets.find(t=>t.id==='player'));
            const file=await writeLegacyArchive({version:format==='ysm-v1'?1:2,files:source.files});
            const verify=(body,target=format)=>fetch(url+'/api/export/'+target,{method:'POST',body,redirect:'error',
                headers:{'Content-Type':'application/octet-stream','X-YSM-Verify-Source':'1'}});
            const verified=await verify(file);
            assert.equal(verified.status,204,await verified.text());
            const id=verified.headers.get('X-YSM-Model-Id');
            assert(id && id===reference.headers.get('X-YSM-Model-Id'),'Model ID changed between writers');
            const shared=Buffer.from(await file.arrayBuffer());
            await compareReaders(call,shared,parsed);
            assert.equal((await verify(file,'ysm-v3')).status,422);
            shared[8]^=1;
            assert.equal((await verify(shared)).status,422);
            console.log(format,'Web Crypto 与原生写入的模型标识相同，错误版本及损坏校验和均已拒绝');
        }
    }
},undefined,temp('desktop','打包自检-'));
