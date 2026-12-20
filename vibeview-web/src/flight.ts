// Capacity is fixed so a new arrival never has to rebuild the SVG or its masks.
export const maxPlanes=10;
type Random=()=>number;
type Flight=ReturnType<typeof newFlight>;
const tau=Math.PI*2;

export function newFlight(random:Random=Math.random){
    const range=(lo:number,hi:number)=>lo+(hi-lo)*random();
    return {
        age:0,duration:range(17,33),size:range(.53,1.12),
        entry:range(.76,1.04),bend:range(.47,1.12),rise:range(.54,.99),
        turn:range(.56,.73),left:range(.05,.35),high:range(.09,.32),
        exit:range(.73,.97),sweep:range(.4,.79),lift:range(.3,.67),
        sway:range(.022,.083),phase:random()*tau,wind:range(6,13),
        roll:random()*tau,spin:range(.075,.39)*(random()<.5?-1:1),
        yaw:random()*tau,pitch:random()*tau,yawRate:range(.19,.55),pitchRate:range(.24,.69)
    };
}

function cubic(t:number,a:number,b:number,c:number,d:number){
    const u=1-t;
    return u*u*u*a+3*u*u*t*b+3*u*t*t*c+t*t*t*d;
}

// The two curves share a tangent at the turn. Wind fades out at both ends.
export function flightPath(t:number,f:Flight){
    const {turn,left,high}=f;
    const rising=t<turn;
    const u=rising?t/turn:(t-turn)/(1-turn);
    const drift=f.sway*Math.sin(Math.PI*t)**2;
    const phase=f.phase+f.wind*t;
    const x=rising?cubic(u,f.entry,f.bend,left,left):cubic(u,left,left,f.sweep,f.exit);
    const y=rising?cubic(u,1.24,f.rise,high+turn*f.lift/3,high)
        :cubic(u,high,high-(1-turn)*f.lift/3,.052,-.085);
    return {x:x+drift*Math.sin(phase),y:y+.55*drift*Math.cos(phase),scale:f.size*Math.pow(1-.82*t,1.55)};
}

// Each slot is recycled only after its previous triangle has gone offscreen.
export function createStream(random:Random=Math.random){
    const slots=Array<Flight|null>(maxPlanes).fill(null);
    const initial=5+Math.floor(random()*4);
    const centres:{x:number;y:number}[]=[];
    for(let i=0;i<initial;i++){
        const f=newFlight(random);
        // Start with a populated page but avoid covering one triangle with another.
        for(let attempt=0;attempt<12;attempt++){
            const t=i===0 ? .125+random()*.095 : .13+random()*.79;
            const p=flightPath(t,f);
            if(attempt<11 && centres.some(c=>Math.hypot(p.x-c.x,p.y-c.y)<.115))continue;
            centres.push(p);
            f.age=t*f.duration;
            break;
        }
        slots[i]=f;
    }
    let untilNext=.5+random()*3;
    function advance(seconds:number){
        let alive=0;
        for(let i=0;i<slots.length;i++){
            const f=slots[i];
            if(!f)continue;
            f.age+=seconds;
            if(f.age>=f.duration)slots[i]=null;
            else alive++;
        }
        untilNext-=seconds;
        if(alive<4)untilNext=Math.min(untilNext,.9);
        if(untilNext>0)return;
        const free=slots.indexOf(null);
        if(free<0)return; // Keep an overdue arrival pending until a slot opens.
        slots[free]=newFlight(random);
        // A short gap occasionally creates a pair. Ease off as the field fills.
        if(alive>=8)untilNext=3.7+random()*2.9;
        else if(alive<4||random()<.23)untilNext=.55+random()*1.05;
        else untilNext=1.7+random()*4.2;
    }
    return {slots,advance};
}

// Rotate the three coplanar vertices in space, then project into the overscanned SVG.
export function projectPlane(t:number,f:Flight,w:number,h:number){
    const {x,y,scale}=flightPath(t,f);
    const age=t*f.duration;
    const roll=f.roll+age*f.spin;
    const yaw=1.24*Math.sin(age*f.yawRate+f.yaw);
    const pitch=.64*Math.sin(age*f.pitchRate+f.pitch);
    const radius=Math.min(.18*w,.265*h)/Math.sqrt(3);
    const points=[];
    for(let i=0;i<3;i++){
        const angle=(i*2/3-.5)*Math.PI;
        const a=Math.cos(angle),b=Math.sin(angle);
        const px=a*Math.cos(yaw);
        const py=b*Math.cos(pitch)+a*Math.sin(yaw)*Math.sin(pitch);
        const pz=b*Math.sin(pitch)-a*Math.sin(yaw)*Math.cos(pitch);
        const k=radius/(1/scale-.16*pz);
        const dx=k*(px*Math.cos(roll)-py*Math.sin(roll));
        const dy=k*(py*Math.cos(roll)+px*Math.sin(roll));
        points.push([100+1000*(x+dx/w),50+1000*(y+dy/h)]);
    }
    return points;
}

export function animatePlanes(host:HTMLElement,stream:ReturnType<typeof createStream>,reduceMotion=false){
    const planes=host.querySelectorAll('polygon');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let frame=0,last=0,w=0,h=0;
    function draw(){
        if(!w||!h)return;
        planes.forEach((node,index)=>{
            const flight=stream.slots[index];
            if(!flight){
                if(node.hasAttribute('points'))node.removeAttribute('points');
                return;
            }
            const points=projectPlane(flight.age/flight.duration,flight,w,h);
            node.setAttribute('points',points.map(([x,y])=>x.toFixed(2)+','+y.toFixed(2)).join(' '));
        });
    }
    function tick(now:number){
        // These slow decorative planes only need 30 Hz. On a high refresh
        // monitor mutating every SVG polygon at display rate forces layout
        // even when the user has paused the model.
        if(!last || now-last>=1000/30-.5){
            if(last)stream.advance(Math.min(now-last,100)/1000);
            last=now;
            draw();
        }
        frame=requestAnimationFrame(tick);
    }
    function sync(){
        cancelAnimationFrame(frame);
        last=0;
        w=host.clientWidth;
        h=host.clientHeight;
        if(!w||!h||document.hidden)return;
        draw();
        if(!reduced.matches&&!reduceMotion)frame=requestAnimationFrame(tick);
    }
    const observer=new ResizeObserver(sync);
    observer.observe(host);
    document.addEventListener('visibilitychange',sync);
    reduced.addEventListener('change',sync);
    sync();
    return ()=>{
        observer.disconnect();
        cancelAnimationFrame(frame);
        document.removeEventListener('visibilitychange',sync);
        reduced.removeEventListener('change',sync);
    };
}
