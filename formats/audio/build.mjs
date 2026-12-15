import {existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {capture,mkdir,root,run,text} from '../../tools/project.mjs';

export function buildAudio({sdk,python,upstream,rev,out,offline}){
    const cache=join(root,'native-cache');
    const deps=[
        ['ogg','xiph/ogg','v1.3.6','be05b13e98b048f0b5a0f5fa8ce514d56db5f822'],
        ['opus','xiph/opus','v1.6.1','22244de5a79bd1d6d623c32e72bf1954b56235be'],
        ['vorbis','xiph/vorbis','v1.3.7','0657aee69dec8508a0011f47f3b69d7538e9d262'],
        ['speexdsp','xiph/speexdsp','SpeexDSP-1.2.1','1b28a0f61bc31162979e1f26f3981fc3637095c8'],
        ['abseil','abseil/abseil-cpp','20260817.0','2065f4ded0558c6f89fee67c8e5228feb4eb960e'],
    ];
    for(const [name,repo,tag,sha] of deps){
        const path=join(cache,name);
        if(!existsSync(path)&&!offline)
            run('git',['clone','--depth','1','--single-branch','--branch',tag,'https://github.com/'+repo+'.git',path]);
        if(capture('git',['-C',path,'rev-parse','HEAD']).trim()!==sha)throw Error('请检查音效依赖 '+name);
    }
    const build=mkdir(join(out,'audio')),src=mkdir(join(build,'ysm'));
    mkdir(join(src,'codec'));
    function file(folder,from,to=from){
        let content=capture('git',['-C',upstream,'show',rev+':modules/'+folder+'/'+from]);
        // Wasm's max_align_t occupies 24 bytes. alignas requires its alignment.
        if(from==='pimpl.h')content=content.replace('sizeof(std::max_align_t)','alignof(std::max_align_t)');
        const target=join(src,to);
        if(!existsSync(target)||text(target)!==content)writeFileSync(target,content);
    }
    for(const name of ['pimpl.h','non_copyable.h','scope_guard.h','buffer_base.h','buffer_managed.h','buffer_managed.cc'])
        file('core/src',name);
    for(const name of ['audio','mini_ogg','ogg_muxer','opus']){
        file('codec/include/codec',name+'.h','codec/'+name+'.h');
        file('codec/src/codec',name+'.cc');
    }
    run(python,[join(sdk,'emcmake.py'),'cmake','-G','Ninja','-S',import.meta.dirname,'-B',build,
        '-DCMAKE_BUILD_TYPE=Release','-DCMAKE_POLICY_VERSION_MINIMUM=3.10',
        '-DYSM:PATH='+src,'-DCACHE_ROOT:PATH='+cache,'-DOUTPUT_DIR:PATH='+out]);
    run('cmake',['--build',build,'--target','sound','--parallel','5']);
}
