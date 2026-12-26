import {defaultEntries} from '../wheel.ts';
import {emissivePath} from '../effectConfig.ts';
import {updateOptions} from '../effectResources.ts';
import {imageFormats,imageInfo} from './images.ts';
import {type Compiler,describe,texturePaths} from './compile.ts';
import type {newContainer} from './container.ts';
import {nonempty,type Raw,type Source} from './source.ts';
import {Proto} from './proto.ts';
import type {V3Model} from './v3Records.ts';

type Settings=V3Model['info']['properties'];
type Images=ReturnType<typeof media>;

// YSM accepts encoded source images. Keep their pixels and their correct MIME
// descriptions instead of re-encoding GUI layers as lossy browser screenshots.
export function media(source:Source,out:ReturnType<typeof newContainer>){
    function image(data:Uint8Array,label:string){
        try{
            const {encoding,width,height}=imageInfo(data);
            return {encoding:imageFormats[encoding],width,height,decoded:width*65536+height};
        }catch(e){throw Error(label+' · '+(e as Error).message)}
    }
    function asset(path:string,role:string){
        const bytes=source.get(path,role),{encoding,width,height,decoded}=image(bytes,path);
        return new Proto().num(1,out.add(bytes,encoding,decoded)).text(2,encoding).num(3,width).num(4,height).num(5,1);
    }
    function texture(t:Raw|string){
        const {uv,normal,specular}=texturePaths(t);
        const glow=emissivePath(t,uv,source.origin||'3.0.0',source.has);
        const result=new Proto().add(1,asset(uv,'texture'));
        if(nonempty(normal))result.add(2,asset(normal,'texture/normal'));
        if(nonempty(specular))result.add(3,asset(specular,'texture/specular'));
        if(glow)result.add(4,asset(glow,'texture/emissive'));
        return result;
    }
    function thumbnail(name:'thumb-button'|'thumb-icon',bytes:Uint8Array){
        const {encoding,decoded}=image(bytes,name);
        out.images.set(name,{data:bytes,encoding,decoded});
    }
    return {asset,texture,thumbnail};
}

function wheel(p:Settings,build:Compiler,pictures:Images){
    const settings=new Proto().strings(1,p.extra.length?p.extra:defaultEntries.map(e=>[e.key,e.text]));
    for(const b of p.buttons){
        const button=new Proto().text(1,b.id).text(2,b.name).text(3,b.sound);
        for(const f of b.forms){
            const actionOnly=!f.value.trim()&&f.type==='radio'&&f.labels.length>0;
            if(!actionOnly&&!f.value.trim())throw Error('轮盘表单没有表达式 · '+b.id+' / '+f.title);
            const [[read],[write],...actions]=build.programs([
                ['EXPRESSION',actionOnly?'0':f.value],
                ['CONFIG_WRITE',actionOnly?'return;':f.value+'=t.value'],
                ...f.labels.map(([,expr]):[string,string]=>['INSTRUCTION',expr]),
            ]);
            const form=new Proto().text(1,f.type).text(2,f.title).text(3,f.description).add(4,read)
                .float(5,f.step).float(6,f.min).float(7,f.max);
            f.labels.forEach(([name],i)=>form.add(8,new Proto().text(1,name).add(2,actions[i][0])));
            button.add(4,form.add(9,write));
        }
        settings.add(2,button);
    }
    for(const g of p.groups)settings.add(3,new Proto().text(1,g.id).strings(2,g.entries));
    settings.text(4,p.defaultTexture,true).text(5,p.previewAnimation,true).num(6,+p.disableRotation);
    if(nonempty(p.foreground))settings.add(7,pictures.asset(p.foreground,'gui-foreground'));
    if(nonempty(p.background))settings.add(8,pictures.asset(p.background,'gui-background'));
    return settings;
}

export function modelSettings(p:Settings){
    return new Proto().float(1,p.heightScale).float(2,p.widthScale).num(3,+p.renderLayersFirst)
        .num(4,+p.allCutout).num(5,+p.guiNoLighting).num(6,+p.mergeMultiline);
}

export function modelInfo(source:Source,desc:ReturnType<typeof describe>,build:Compiler,pictures:Images,preview?:Uint8Array){
    const {metadata:m,properties:p}=desc;
    const settings=wheel(p,build,pictures);
    const meta=new Proto();
    if(m){
        meta.text(1,m.name).text(2,m.tips,true).add(3,new Proto().text(1,m.license).text(2,m.licenseDescription,true));
        for(const a of m.authors){
            const author=new Proto().text(1,a.name).text(2,a.role).strings(3,a.contact).text(4,a.comment,true);
            if(nonempty(a.avatar))author.add(5,pictures.asset(a.avatar,'avatar'));
            meta.add(4,author);
        }
        meta.strings(5,m.links);
    }
    const info=new Proto(),props=source.props;
    for(const [key,path] of source.languages){
        const entries=Object.entries(source.json(path,'language')).filter((e):e is [string,string]=>typeof e[1]==='string');
        info.add(1,new Proto().text(1,key).strings(2,entries,true));
    }
    const authored=nonempty(props.thumbnail);
    if(nonempty(props.icon))pictures.thumbnail('thumb-icon',source.get(props.icon,'icon'));
    if(authored)pictures.thumbnail('thumb-button',source.get(props.thumbnail,'thumbnail'));
    else if(preview)pictures.thumbnail('thumb-button',preview);
    else throw Error('需要模型选择界面预览图');
    // All source files, including the replacement models and physics, must
    // have participated in the canonical hash before computing the identity.
    function finish(id:string){
        const properties=new Proto().text(1,id).num(2,+p.free).text(3,source.origin||'3.0.0');
        const updates=updateOptions(props.individual_extra_player_update,props.individual_shadow_player_update);
        if(updates.individualExtraPlayerUpdate!==undefined)properties.num(4,+updates.individualExtraPlayerUpdate,true);
        if(updates.individualShadowPlayerUpdate!==undefined)properties.num(5,+updates.individualShadowPlayerUpdate,true);
        info.add(2,properties).add(3,settings);
        if(m)info.add(4,meta);
        info.num(6,authored?1:2);
        if(nonempty(props.icon))info.num(7,1);
        return info;
    }
    return {settings,authored,finish};
}
