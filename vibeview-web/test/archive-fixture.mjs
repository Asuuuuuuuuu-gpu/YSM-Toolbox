import {createCipheriv,createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';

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
export function member(version,path,contents){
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
export function archive(version,...members){
    // Recompute the checksum even for malformed members to exercise inner checks.
    const body=Buffer.concat(members);
    return Buffer.concat([Buffer.from('YSGP'),u32(version),md5(body),body]);
}
