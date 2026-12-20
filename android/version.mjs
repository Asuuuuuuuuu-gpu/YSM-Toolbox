// These builds predate the RC -> stable -> revision ordering. In particular
// 0.1.9rc3 was a local preview *after* 0.1.9r2. Never renumber old APKs.
const existing=new Map([['0.1.7',1007],['0.1.8',1008],['0.1.9',1009],['0.1.9r2',1011],['0.1.9rc3',1012]]);

export function androidVersionCode(version,override){
    if(override!==undefined){
        if(!/^[1-9]\d*$/.test(override)||Number(override)>2147483647)throw Error('无效的版本代码');
        return Number(override);
    }
    if(existing.has(version))return existing.get(version);
    const match=/^(\d+)\.(\d+)\.(\d+)(?:(rc|r)([1-9]\d*))?$/.exec(version);
    if(!match)throw Error('无效的版本号 '+version);
    const [,major,minor,patch,tag,n]=match;
    if(+minor>99||+patch>99||+n>499)throw Error('次版本和补丁须小于 100，修订号须小于 500');
    // Give every patch 999 distinct codes. Fail rather than allowing
    // overflow to silently consume a later patch's range.
    const rank=tag==='rc'?Number(n):500+Number(n??0);
    const code=(Number(major)*10000+Number(minor)*100+Number(patch))*1000+rank;
    if(code>2147483647)throw Error('Android 版本码超出范围');
    return code;
}
