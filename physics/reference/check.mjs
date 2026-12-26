import {existsSync,globSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter,join} from 'node:path';
import {core,jdk,options,run,temp} from '../../tools/project.mjs';
import {compile,parser,quickbuf,shade,snapshot} from '../upstream.mjs';

const args=options(['java-home'],[],['sample']);
const sample=realpathSync(args.sample),java=jdk(args['java-home']);
const build=join(core,'build'),lib=join(build,'install/vibeview-core/lib');
const classpath=['classes/java/main','classes/java/test','resources/main','install/vibeview-core/lib/*'].map(p=>join(build,p));
if(!existsSync(join(lib,'ysm-3.0-snap2.jar')) || !existsSync(join(classpath[1],'vibeview/core/ModelExportCheck.class')))
    throw Error('请先运行 Gradle testClasses installDist');
const gradle=process.env.GRADLE_USER_HOME||join(homedir(),'.gradle');
const base=join(gradle,'caches/modules-2/files-2.1/org.jetbrains/annotations');
const annotations=globSync('**/annotations-*.jar',{cwd:base}).filter(p=>/annotations-[\d.]+\.jar$/.test(p)).sort().at(-1);
if(!annotations)throw Error('Gradle 缓存中缺少 JetBrains annotations');

// Only the isolated reference compiler sees these upstream classes.
const work=temp('physics','reference-');
const units=['RawModelAssembler','RawModelDiagnostic','pojo/manifest/models/PlayerModelFiles'].map(p=>parser+'/'+p+'.java');
const src=snapshot(work,false,[...units,'src/main/proto'],true,'967b8cd089b8c5e9b80975d2995fb9b3903f5d57');
// Keep the snap2-compatible reference assembler and adapt only the parser
// call boundary for the current physics definition and geometry input.
const assembler=join(src,parser,'RawModelAssembler.java');
writeFileSync(assembler,readFileSync(assembler,'utf8')
    .replace('PhysicsRawParser.parse(RawModelSource.readUtf8(physics), pose)',
        'PhysicsCompiler.parse(files.physics, RawModelSource.readUtf8(physics), pose, main.model)')
    .replace('rigidBodies().get(index).boneUnsafe()', 'rigidBodies().get(index.bodyIndex()).boneUnsafe()'));
const out=quickbuf(java,src,['asset/model/ModelData.proto'],true);
const file=join(out,'com/elfmcys/ysm/proto/mixel/asset/model/ModelDataProto.java');
shade(file);
const classes=compile(java,join(work,'classes'),[...classpath,join(base,annotations)],[...units.map(p=>join(src,p)),file]);
const launcher=compile(java,join(work,'launcher'),[classes,...classpath],[join(import.meta.dirname,'MxcReferenceCheck.java')]);
run(java.bin('java'),['-Dfile.encoding=UTF-8','-cp',[launcher,...classpath].join(delimiter),'vibeview.core.MxcReferenceCheck',
    join(core,'native/ysm.dll'),sample,classes]);
