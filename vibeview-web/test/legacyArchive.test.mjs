import assert from 'node:assert/strict';
import test from 'node:test';
import {createCipheriv,createHash,randomBytes} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {zipSync} from 'fflate';

globalThis.__TOOLBOX_PLATFORM__='android';
const {readLegacyArchive}=await import('../src/legacyArchive.ts');
const {openFile}=await import('../src/raw.ts');
const {single,readEntry,evict}=await import('../src/library.ts');

// Small deterministic fixtures following LegacyExport.java. Use Node's codecs
// independently of the browser reader. Never read a model from the filesystem.
const md5=bytes=>createHash('md5').update(bytes).digest();
function u32(n){
    const bytes=Buffer.alloc(4);
    bytes.writeUInt32BE(n);
    return bytes;
}
function wrappingKey(payload){
    // java.util.Random(ByteBuffer.wrap(md5(payload)).getLong(8)).nextBytes(key)
    const multiplier=0x5deece66dn;
    let seed=md5(payload).readBigUInt64BE(8)^multiplier;
    const key=Buffer.alloc(16);
    for(let i=0;i<key.length;i+=4){
        seed=BigInt.asUintN(48,seed*multiplier+11n);
        key.writeUInt32LE(Number(seed>>16n),i);
    }
    return key;
}
function member(version,path,contents){
    const raw=Buffer.from(path);
    const name=version===1?raw:Buffer.from(raw.toString('base64'));
    const key=md5(Buffer.concat([raw,Buffer.from([1])]));
    const iv=md5(Buffer.concat([raw,Buffer.from([2])]));
    function encrypt(key,bytes){
        const cipher=createCipheriv('aes-128-cbc',key,iv);
        return Buffer.concat([cipher.update(bytes),cipher.final()]);
    }
    const payload=encrypt(key,deflateSync(contents));
    const field=version===1?key:Buffer.concat([u32(32),encrypt(wrappingKey(payload),key)]);
    return Buffer.concat([u32(name.length),name,u32(payload.length),field,iv,payload]);
}
function archive(version,...members){
    // Recompute the checksum even for malformed members to exercise inner checks.
    const body=Buffer.concat(members);
    return Buffer.concat([Buffer.from('YSGP'),u32(version),md5(body),body]);
}
const read=bytes=>readLegacyArchive(new File([bytes],'测试.ysm'));
const manifest=JSON.stringify({metadata:{name:'样例'},files:{player:{model:'模型/人物.json'}}});
for(const version of [1,2]){
    const first=member(version,'ysm.json',manifest);

    test('YSM v'+version+' preserves independent text, binary and empty members',async()=>{
        const entries=[
            ['ysm.json',Buffer.from(manifest)],
            ['模型/人物.json',Buffer.from('{"bones":[]}')],
            ['纹理/测试 01.png',Buffer.from([0,0xff,0x80,0,7,0,0xfe])],
            ['empty.txt',Buffer.alloc(0)],
        ];
        const bytes=archive(version,...entries.map(([path,data])=>member(version,path,data)));
        const {files,version:decodedVersion}=await read(bytes);
        assert.equal(decodedVersion,version);
        assert(files instanceof Map);
        assert.equal(files.size,entries.length);
        for(const [path,data] of entries){
            const file=files.get(path);
            assert(file instanceof File,path);
            assert.deepEqual(Buffer.from(await file.arrayBuffer()),data,path);
        }
    });

    test('YSM v'+version+' rejects bad checksums, incomplete headers and truncated members',async()=>{
        const bytes=archive(version,first);
        bytes[8]^=1;
        await assert.rejects(read(bytes));
        for(const n of [0,3,7,23])await assert.rejects(read(bytes.subarray(0,n)));
        for(const n of [1,4,5,first.length-1])await assert.rejects(read(archive(version,first.subarray(0,n))));
        await assert.rejects(read(archive(version,first,Buffer.of(0))));
    });

    test('YSM v'+version+' bounds every length field before reading a member',async()=>{
        const sizeOffset=4+first.readUInt32BE(0);
        const offsets=version===1?[0,sizeOffset]:[0,sizeOffset,sizeOffset+4];
        for(const offset of offsets){
            const invalid=Buffer.from(first);
            invalid.writeUInt32BE(0xffffffff,offset);
            await assert.rejects(read(archive(version,invalid)),undefined,'offset '+offset);
        }
    });

    test('YSM v'+version+' rejects duplicate names and unsafe relative paths',async()=>{
        await assert.rejects(read(archive(version,first,first)));
        for(const path of ['../a','models/../../a','..\\a','/abs','C:/abs','a\0b']){
            const bytes=archive(version,first,member(version,path,'x'));
            await assert.rejects(read(bytes),undefined,path);
        }
    });
}

test('unrecognized YSM headers cannot be treated as legacy source members',async()=>{
    const bytes=archive(1,member(1,'ysm.json',manifest));
    bytes[0]=0;
    await assert.rejects(read(bytes));
    bytes[0]=0x59;
    bytes.writeUInt32BE(3,4);
    await assert.rejects(read(bytes));
});

test('v1 and v2 remain read-only in the mobile viewer and nested ZIP libraries',async()=>{
    const model=JSON.stringify({'minecraft:geometry':[{bones:[{name:'root',cubes:[
        {origin:[0,0,0],size:[2,3,4],uv:[0,0]}
    ]}]}]});
    const packed={};
    for(const v of [1,2]){
        const name='item'+v+'.ysm';
        const bytes=archive(v,member(v,'ysm.json',manifest),member(v,'模型/人物.json',model));
        const bundle=await openFile(new File([bytes],name));
        assert.equal(bundle.name,'样例');
        assert.equal(bundle.format,'YSM v'+v);
        assert.equal(bundle.expandedBytes,Buffer.byteLength(manifest)+Buffer.byteLength(model));
        assert.equal(bundle.targets[0].geometry.main[0].cubes.length,1);
        assert(!('source' in bundle));
        packed[name]=bytes;
    }
    const zip=await single(new File([zipSync(packed)],'gallery.zip')).load();
    assert.equal(zip.entries.length,2);
    for(const entry of zip.entries)assert(!('source' in await entry.load()));
});

test('unsupported models have explicit guidance, never a network fallback',async t=>{
    const request=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected service call')});
    const input=bytes=>openFile(new File([bytes],'sample.ysm'));
    await assert.rejects(input(archive(1,member(1,'main.json','{}'))),/ysm\.json/);
    await assert.rejects(input('\ufeffYSGP\r\n<format> 32\r\n'),/YSM v3/);
    await assert.rejects(input('\ufeffYSGP2.0 summary'),/YSM v3/);
    await assert.rejects(input('\ufeffYSGP2\n\n'),/MXC/);
    await assert.rejects(openFile(new File(['x'],'sample.MXC')),/MXC/);
    assert.equal(request.mock.callCount(),0);
});

test('file size is checked before buffering, bad v2 payloads are rejected',async()=>{
    await assert.rejects(readLegacyArchive({size:256*1024*1024+1}),/256 MiB/);
    const broken=member(2,'ysm.json',manifest);
    // Change the IV so the inner stream is invalid even with a correct archive checksum.
    broken[4+broken.readUInt32BE(0)+4+4+32]^=0x10;
    await assert.rejects(read(archive(2,broken)),/损坏/);
});

test('large archives use bounded reads across member and checksum boundaries',async()=>{
    const data=randomBytes(2*1024*1024+100);
    const file=new File([archive(2,member(2,'a',data),member(2,'b',data),member(2,'c','end'))],'many.ysm');
    const ranges=[];
    const result=await readLegacyArchive({
        size:file.size,
        slice(start,end){ranges.push(end-start);return file.slice(start,end)}
    });
    assert(file.size>4*1024*1024);
    assert(Math.max(...ranges)<=4*1024*1024);
    assert.equal(result.expandedBytes,2*data.length+3);
    assert.deepEqual(Buffer.from(await result.files.get('b').arrayBuffer()),data);
    assert.equal(await result.files.get('c').text(),'end');
});

test('standalone opens share two slots, recover from errors and charge expanded data to cache',async()=>{
    evict();
    let active=0,peak=0,reads=0;
    const items=Array.from({length:6},(_,i)=>({bytes:10,load:async()=>{
        reads++;
        peak=Math.max(peak,++active);
        await new Promise(resolve=>setTimeout(resolve,1));
        active--;
        if(!i)throw Error('unreadable');
        return {targets:[{}],expandedBytes:40*1024*1024};
    }}));
    const tasks=items.map(readEntry);
    assert.equal(readEntry(items[4]),tasks[4]);
    const results=await Promise.allSettled(tasks);
    assert.equal(results[0].status,'rejected');
    assert.equal(results.filter(r=>r.status==='fulfilled').length,5);
    assert.equal(peak,2);
    assert.equal(reads,6);
    await readEntry(items[1]);
    assert.equal(reads,7);
    evict();
});

test('reopening an evicted queued entry only decodes the new request',async()=>{
    evict();
    const blockers=[];
    const busy=[0,1].map(()=>readEntry({bytes:1,load:()=>new Promise(resolve=>blockers.push(resolve))}));
    let reads=0;
    const entry={bytes:1,load:async()=>({targets:[{}],read:++reads})};
    const canceled=assert.rejects(readEntry(entry),{name:'AbortError'});
    evict([entry]);
    const reopened=readEntry(entry);
    for(const resolve of blockers)resolve({targets:[{}]});
    await Promise.all([...busy,canceled,reopened]);
    assert.equal(reads,1);
    assert.equal((await readEntry(entry)).read,1);
    evict();
});

test('file providers and outdated WebViews give actionable feedback',async t=>{
    const file={name:'a.ysm',size:260,slice(){throw new DOMException('unavailable','NotReadableError')}};
    await assert.rejects(openFile(file),/下载/);
    const decoder=globalThis.DecompressionStream;
    t.after(()=>{globalThis.DecompressionStream=decoder});
    globalThis.DecompressionStream=undefined;
    await assert.rejects(openFile(file),/WebView/);
});
