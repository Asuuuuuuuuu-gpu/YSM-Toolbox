export function timeTolerance(elapsed:number,duration:number){
    return Math.min(duration*1e-6,8*Number.EPSILON*Math.max(1,elapsed));
}

// At exactly the end tick YSM still displays the last pose. The next sample
// enters the new cycle. Keep pose sampling and instruction cursors in sync,
// including boundaries such as 0.3 / 0.1.
export function loopTime(elapsed:number,duration:number){
    if(!(duration>0) || elapsed<=0)return elapsed;
    const nearest=Math.round(elapsed/duration);
    const epsilon=timeTolerance(elapsed,duration);
    if(nearest>0 && Math.abs(elapsed-nearest*duration)<=epsilon)return duration;
    return elapsed%duration;
}

// Ignore time spent in a hidden document. Throttling rendering must not
// slow the animation clock or make it catch up after a tab is restored.
export function animate(step:(delta:number)=>void,interval:()=>number=()=>0,phase=1){
    let last=performance.now(),id=0,due=0,period=0;
    function tick(now:number){
        const elapsed=now-last;
        const next=interval();
        if(!Number.isFinite(next)){
            // Suspended cards don't accumulate wall time or replay hidden events.
            last=now;due=period=0;
        }else{
            if(!due||next!==period){
                due=last+next*phase;
                period=next;
            }
            if(now+.5>=due && elapsed>0){
                due=now-due>=next?now+next:due+next;
                last=now;
                step(elapsed/1000);
            }
        }
        id=requestAnimationFrame(tick);
    }
    function visibility(){
        cancelAnimationFrame(id);
        last=performance.now();
        due=0;
        if(!document.hidden)id=requestAnimationFrame(tick);
    }
    document.addEventListener('visibilitychange',visibility);
    visibility();
    return ()=>{
        cancelAnimationFrame(id);
        document.removeEventListener('visibilitychange',visibility);
    };
}
