// The recorder supplies complete frames. Each has its own palette so a
// later action can reveal colours absent from the first frame.
function indexed(pixels:Uint8ClampedArray,transparent:boolean){
    const indices=new Uint8Array(pixels.length/4);
    const colors=transparent?[0,0,0]:[];
    const exact=new Map<number,number>();
    for(let i=0;i<pixels.length;i+=4){
        if(transparent && pixels[i+3]<128)continue;
        const key=pixels[i]<<16|pixels[i+1]<<8|pixels[i+2];
        let slot=exact.get(key);
        if(slot===undefined){
            slot=colors.length/3;
            if(slot===256)return quantize(pixels,transparent,indices);
            exact.set(key,slot);
            colors.push(pixels[i],pixels[i+1],pixels[i+2]);
        }
        indices[i>>2]=slot;
    }
    return {indices,colors};
}

// Weighted median cut on a 5-bit histogram. Average the original RGB values,
// preserving flat areas such as the background and nameplate.
function quantize(pixels:Uint8ClampedArray,transparent:boolean,indices:Uint8Array){
    const counts=new Uint32Array(32768),sums=new Uint32Array(32768*3);
    const cell=(i:number)=>(pixels[i]>>3)<<10|(pixels[i+1]>>3)<<5|pixels[i+2]>>3;
    const bins:number[]=[];
    for(let i=0;i<pixels.length;i+=4){
        if(transparent && pixels[i+3]<128)continue;
        const key=cell(i);
        if(counts[key]++===0)bins.push(key);
        for(let c=0;c<3;c++)sums[key*3+c]+=pixels[i+c];
    }
    function box(keys:number[]){
        const low=[31,31,31],high=[0,0,0];
        let weight=0;
        for(const key of keys){
            weight+=counts[key];
            for(let c=0;c<3;c++){
                const v=(key>>(c*5))&31;
                if(v<low[c])low[c]=v;
                if(v>high[c])high[c]=v;
            }
        }
        const spans=high.map((x,c)=>x-low[c]),span=Math.max(...spans);
        return {keys,weight,shift:5*spans.indexOf(span),score:span*Math.sqrt(weight)};
    }
    const boxes=[box(bins)];
    while(boxes.length<(transparent?255:256)){
        let best=0;
        for(let i=1;i<boxes.length;i++)if(boxes[i].score>boxes[best].score)best=i;
        const {keys,weight,shift,score}=boxes[best];
        if(!score)break;
        keys.sort((a,b)=>((a>>shift)&31)-((b>>shift)&31));
        let cut=1,total=counts[keys[0]];
        while(cut<keys.length-1 && total*2<weight)total+=counts[keys[cut++]];
        boxes[best]=box(keys.slice(0,cut));
        boxes.push(box(keys.slice(cut)));
    }
    const colors=transparent?[0,0,0]:[],palette=new Uint8Array(32768);
    for(const {keys,weight} of boxes){
        const rgb=[0,0,0];
        for(const key of keys){
            palette[key]=colors.length/3;
            for(let c=0;c<3;c++)rgb[c]+=sums[key*3+c];
        }
        for(const sum of rgb)colors.push(Math.round(sum/weight));
    }
    for(let i=0;i<pixels.length;i+=4)indices[i>>2]=transparent && pixels[i+3]<128?0:palette[cell(i)];
    return {indices,colors};
}

function lzw(indices:Uint8Array,minimum:number){
    const clear=1<<minimum,end=clear+1,table=new Map<number,number>();
    // One code per pixel at most, plus periodic clear codes and sub-block lengths.
    const out=new Uint8Array(2*indices.length+16);
    let width=minimum+1,next=end+1,bits=0,held=0,block=1,pos=2;
    out[0]=minimum;
    function byte(value:number){
        if(pos-block===256){out[block]=255;block=pos++}
        out[pos++]=value;
    }
    function emit(code:number){
        held|=code<<bits;
        bits+=width;
        while(bits>=8){byte(held&255);held>>>=8;bits-=8}
        // The decoder adds the preceding dictionary entry on reading this code.
        if(next===(1<<width) && width<12)width++;
    }
    emit(clear);
    let prefix=indices[0];
    for(let i=1;i<indices.length;i++){
        const suffix=indices[i],key=(prefix<<8)|suffix;
        const found=table.get(key);
        if(found!==undefined){prefix=found;continue}
        emit(prefix);
        if(next<4096)table.set(key,next++);
        else{emit(clear);table.clear();width=minimum+1;next=end+1}
        prefix=suffix;
    }
    emit(prefix);
    emit(end);
    if(bits)byte(held);
    out[block]=pos-block-1;
    out[pos++]=0;
    return out.subarray(0,pos);
}

export function gifFrame(frame:ImageData,delayMs:number,transparent:boolean,first:boolean,loop:boolean){
    const {width:w,height:h}=frame;
    const {indices,colors}=indexed(frame.data,transparent);
    const depth=Math.max(1,Math.ceil(Math.log2(colors.length/3)));
    const palette=new Uint8Array(3<<depth);
    palette.set(colors);
    const area=[w&255,w>>8,h&255,h>>8],delay=Math.round(delayMs/10);
    const parts:BlobPart[]=[];
    if(first){
        parts.push('GIF89a',new Uint8Array([...area,0xf0|(depth-1),0,0]),palette);
        if(loop)parts.push(new Uint8Array([33,255,11]),'NETSCAPE2.0',new Uint8Array([3,1,0,0,0]));
    }
    // Clear the previous frame before rendering transparent pixels.
    parts.push(new Uint8Array([33,249,4,transparent?9:4,delay&255,delay>>8,0,0,
        44,0,0,0,0,...area,first?0:0x80|(depth-1)]));
    if(!first)parts.push(palette);
    parts.push(lzw(indices,Math.max(2,depth)));
    return new Blob(parts);
}

export function finishGif(frames:Blob[]){
    if(!frames.length)throw Error('还没有录制到画面');
    return new Blob([...frames,';'],{type:'image/gif'});
}

export type GifInput={image:ImageData;delay:number;transparent:boolean;loop:boolean};
// Both the dedicated worker and the compatibility path have the same output
// limit. Only compressed frames are retained across calls.
export function gifStream(){
    const frames:Blob[]=[];
    let size=0;
    return {
        append({image,delay,transparent,loop}:GifInput){
            const frame=gifFrame(image,delay,transparent,!frames.length,loop);
            size+=frame.size;
            if(size>96*1024*1024)throw Error('动图超过 96 MiB，请缩短时间或减小尺寸');
            return frames.push(frame);
        },
        finish:()=>finishGif(frames),
    };
}
