// Read counters from completed work. A window covers real foreground time,
// independent of playback speed, inspector refresh and the solver's substeps.
export function observeCadence(){
    let previous:{draws:number;results?:number;value?:number}|undefined;
    let elapsed=0,ticks=0,draws=0,results=0,changes=0;
    let complete=true;
    function reset(){
        previous=undefined;
        elapsed=ticks=draws=results=changes=0;
        complete=true;
    }
    function sample(delta:number,painted:number,solved?:number,value?:number){
        if(!Number.isFinite(delta)||delta<=0)return;
        const last=previous;
        if(!last||painted<last.draws||solved!==undefined&&last.results!==undefined&&solved<last.results||
            (solved===undefined)!==(last.results===undefined)){
            reset();
            previous={draws:painted,results:solved,value};
            return;
        }
        elapsed+=delta;
        ticks++;
        draws+=painted-last.draws;
        results+=(solved??0)-(last.results??0);
        if(!Number.isFinite(value)||!Number.isFinite(last.value))complete=false;
        else if(value!==last.value)changes++;
        last.draws=painted;last.results=solved;last.value=value;
        if(elapsed<1-1e-9)return;
        const reading={
            updates:ticks/elapsed,draws:draws/elapsed,frameMs:draws?1000*elapsed/draws:undefined,
            results:solved===undefined?undefined:results/elapsed,changes:complete?changes/elapsed:undefined,
        };
        reset();
        previous=last;
        return reading;
    }
    return {reset,sample};
}
