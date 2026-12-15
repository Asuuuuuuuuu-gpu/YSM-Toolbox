// One regular octagon with vertices on the axes and diagonals. Each cell is
// bounded by two neighbouring radii. Keep the separators open at both ends.
const slotCount=8;
const inset=.038;
const inner=.277;
const radius=50;
const step=Math.PI*2/slotCount;
const vertices=Array.from({length:slotCount},(_,i)=>[Math.cos(i*step),Math.sin(i*step)]);

const percent=(value:number)=>Number(value.toFixed(5))+'%';

export const wheelCells=vertices.map(([ax,ay],index)=>{
    const [bx,by]=vertices[(index+1)%slotCount];
    const point=(t:number,r:number)=>[
        radius*(1+r*((1-t)*ax+t*bx)),
        radius*(1+r*((1-t)*ay+t*by)),
    ];
    const polygon=[point(inset,1),point(1-inset,1),point(1-inset,inner),point(inset,inner)];
    const xs=polygon.map(([x])=>x),ys=polygon.map(([,y])=>y);
    const left=Math.min(...xs),top=Math.min(...ys);
    const width=Math.max(...xs)-left,height=Math.max(...ys)-top;
    const localX=(x:number)=>percent((x-left)*100/width);
    const localY=(y:number)=>percent((y-top)*100/height);
    const clip=(points:number[][])=>'polygon('+points.map(([px,py])=>localX(px)+' '+localY(py)).join(', ')+')';
    const [x,y]=point(.5,.709);
    return {
        left:percent(left),top:percent(top),width:percent(width),height:percent(height),
        clipPath:clip(polygon),
        '--rim':clip([polygon[0],polygon[1],point(1-inset,.967),point(inset,.967)]),
        '--label-x':localX(x),'--label-y':localY(y),
    };
});
