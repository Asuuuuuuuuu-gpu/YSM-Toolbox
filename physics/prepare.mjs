import {deepStrictEqual} from 'node:assert';
import {copyFileSync,cpSync,existsSync,globSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {capture,core,fileHash,gradle,jdk,mkdir,options,run,sha256,temp,text} from '../tools/project.mjs';
import {unpack} from '../tools/packages.mjs';
import {cache,compile,parser,quickbuf,shade,snapshot} from './upstream.mjs';

const args=options(['java-home'],['offline','check']),java=jdk(args['java-home']);
const work=temp('physics','prepare-'),native=snapshot(work,true,[
    'modules/physics','modules/lib-jni/src/physics','modules/core/src/profile.h','modules/core/src/pimpl.h',
    'modules/proto/include/proto/baked/compiled_physics.proto.h','third-party/jolt','third-party/yalantinglibs'
],Boolean(args.offline||args.check));
const src=snapshot(work,false,[parser+'/Physics*.java','src/main/java/com/elfmcys/ysm/format/schema/model/physics',
    'src/main/java/com/elfmcys/ysm/model/resource/client/render/PhysicsSpecCompiler.java',
    'src/main/java/com/elfmcys/ysm/model/resource/client/render/PhysicsParameterPlan.java','src/main/proto/common/program.proto',
    'src/main/proto/asset/model/data/physics.proto','src/main/proto/baked/compiled_physics.proto'],Boolean(args.offline||args.check));
function checkout(name,url,tag){
    const path=join(cache,name);
    if(!existsSync(path)){
        if(args.offline || args.check)throw Error('缺少本地依赖 '+name);
        run('git',['clone','--depth','1','--single-branch','--branch',tag,url,path]);
    }
    return path;
}
// The series contains overlapping patches. Validate the combined diff on every run.
function patched(name,folder,expected){
    const base=join(native,'third-party',folder),recipe=text(join(base,'conandata.yml'));
    const field=key=>recipe.match(new RegExp('^ +'+key+': (\\S+)','m'))[1];
    const dir=checkout(name,field('url'),field('tag'));
    if(capture('git',['-C',dir,'rev-parse','HEAD'])!==field('commit'))throw Error('依赖版本不符 '+name);
    const file=join(work,name+'.diff');
    const diff=()=>run('git',['-C',dir,'diff','--binary','--full-index','--output='+file,'HEAD']);
    diff();
    if(!statSync(file).size && !args.check){
        for(const [,patch] of recipe.matchAll(/patch_file: (\S+)/g))
            run('git',['-C',dir,'apply','--whitespace=nowarn','--ignore-space-change',join(base,patch)]);
        diff();
    }
    if(fileHash(file)!==expected)throw Error('依赖补丁校验失败，保留现有文件 '+dir);
    return join(dir,'LICENSE');
}
const conan=globSync('conan/p/mimal*/s/src/LICENSE',{cwd:cache})[0];
const licenses={
    YesSteveModel:join(src,'LICENSE'),'YesSteveModel-Native':join(native,'LICENSE'),
    'YesSteveModel-NOTICE':join(src,'NOTICE.md'),'YesSteveModel-Native-NOTICE':join(native,'THIRD_PARTY_LICENSES.md'),
    JoltPhysics:patched('JoltPhysics-main','jolt','5019a9f42ec7af9991312f8d8da1d125fbb61796e74494dd0dd79b21e585af70'),
    yalantinglibs:patched('yalantinglibs','yalantinglibs','2bb79e0554ffb7be629723b27c23ba9f46113c965e3a42dfa6f1c58cf0c7d1d4'),
    mimalloc:conan && globSync('conan/p/b/mimal*/p/lib/mimalloc.lib',{cwd:cache}).length?join(cache,conan):
        join(checkout('mimalloc','https://github.com/microsoft/mimalloc.git','v3.6.0'),'LICENSE')
};
const generated=quickbuf(java,src,['asset/model/data/physics.proto','baked/compiled_physics.proto'],args.offline);
const base=join(src,'src/main/java/com/elfmcys/ysm'),format=join(generated,'com/elfmcys/ysm/format');
for(const path of ['parser','schema/model/physics']){
    const dir=mkdir(join(format,path)),input=join(base,'format',path);
    for(const file of globSync(path==='parser'?'Physics*.java':'*.java',{cwd:input}))copyFileSync(join(input,file),join(dir,file));
}
// Keep compileSpec and supply the same bind-pose preorder without loading game classes.
const compiler=text(join(base,'model/resource/client/render/PhysicsSpecCompiler.java'))
    .replace('package com.elfmcys.ysm.model.resource.client.render;','package com.elfmcys.ysm.format.parser;')
    .replace(/^import com\.elfmcys\.ysm\.(?:geckolib3|natives|buffer)\..+;\r?\n/gm,'')
    .replace(/    static NativePhysicsBinding compile\(.*?    static CompiledPhysicsSpecProto compileSpec/s,'    static CompiledPhysicsSpecProto compileSpec')
    .replaceAll('List<GeoBone> sortedBones','List<PhysicsBindPose.Bone> sortedBones');
writeFileSync(join(format,'parser/PhysicsSpecCompiler.java'),compiler);
// Keep the upstream slot expansion, field-specific conversions, range checks
// and gravity normalization. The viewer evaluates each source in MAIN first.
const plan=text(join(base,'model/resource/client/render/PhysicsParameterPlan.java'))
    .replace('package com.elfmcys.ysm.model.resource.client.render;','package com.elfmcys.ysm.format.parser;')
    .replace(/^import com\.elfmcys\.ysm\.expression\..+;\r?\n/gm,'')
    .replaceAll('Evaluation evaluation','float[] evaluation')
    .replace('PhysicsModelProto definition, AnimationProtoMapper.ProgramBinder binder','PhysicsModelProto definition')
    .replace('bindInput(binder, source, i)','bindInput(source, i)')
    .replace(/    private static Input bindInput\(.*?    private static CompiledParameterSlotProto slot/s,
        '    private static Input bindInput(PhysicsSourceProto source, int index) {\n'+
        '        boolean condition = source.quantity() == PhysicsQuantity.ACTIVE || source.quantity() == PhysicsQuantity.TARGET_POSE;\n'+
        '        return values -> condition ? (values[index] != 0 ? 1f : 0f) : values[index];\n'+
        '    }\n\n    private static CompiledParameterSlotProto slot');
writeFileSync(join(format,'parser/PhysicsParameterPlan.java'),plan);
const files=globSync('**/*.java',{cwd:generated}).map(file=>join(generated,file));
files.forEach(shade);
gradle(java,['physicsClasspath'],args.offline);
const classes=compile(java,join(work,'classes'),[join(core,'build/physics-classpath/*')],files);
copyFileSync(licenses.YesSteveModel,join(mkdir(join(classes,'META-INF')),'LICENSE-YesSteveModel.txt'));
copyFileSync(licenses['YesSteveModel-NOTICE'],join(classes,'META-INF/NOTICE.md'));
const jar=join(work,'ysm-jolt-physics.jar'),target=join(core,'libs/ysm-jolt-physics.jar');
run(java.bin('jar'),['--create','--file',jar,'--date=2000-01-01T00:00:00Z','-C',classes,'.']);
if(args.check){
    const hashes=file=>Object.fromEntries(Object.entries(unpack(file,name=>name!=='META-INF/MANIFEST.MF')).map(([k,v])=>[k,sha256(v)]));
    const rebuilt=hashes(jar);
    deepStrictEqual(rebuilt,hashes(target));
    for(const [name,file] of Object.entries(licenses))deepStrictEqual(fileHash(file),fileHash(join(import.meta.dirname,'licenses',name+'.txt')));
    console.log('物理模块重建一致',Object.keys(rebuilt).length,'项，全部许可一致');
}else{
    cpSync(native,join(cache,'upstream-physics'),{recursive:true});
    for(const [name,file] of Object.entries(licenses))copyFileSync(file,join(import.meta.dirname,'licenses',name+'.txt'));
    copyFileSync(jar,target);
    console.log('已生成',target);
}
