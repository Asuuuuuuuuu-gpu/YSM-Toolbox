import {PerspectiveCamera,Vector3} from 'three';
import {boneLabel,PoseEditor,sameSegment,type Segment} from './poseEditor.ts';
import {rigLabels} from './poseRig.ts';

function svg<K extends keyof SVGElementTagNameMap>(name:K,attrs:Record<string,string|number>={}){
    const el=document.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [key,v] of Object.entries(attrs))el.setAttribute(key,String(v));
    return el;
}
interface Point {x:number;y:number}
interface Handle {axis:Vector3;radius:number}
interface Box extends Point {w:number;h:number}
interface Link extends Segment {a:Point;b:Point;depth:number;handle?:Vector3}
interface Drag {id:number;x:number;y:number;origin:Vector3;right:Vector3;up:Vector3;normal:Vector3;threshold:number;
    knee?:{name:string;start:number;sign:number}}
const near=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
const limit=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
const textWidth=(label:string)=>Math.ceil(Array.from(label).reduce((n,c)=>n+(c.charCodeAt(0)<128?7.1:12),12));
const touches=(boxes:Box[],x:number,y:number,width:number)=>
    boxes.some(b=>b.y<y+21 && y<b.y+b.h+2 && b.x<x+width+2 && x<b.x+b.w+2);

// A few dense attachment groups can have dozens of coincident pivots.
// Compare candidate tips only with nearby controls, including real joints.
function occupancy(w:number,h:number,size:number,tools:Box[]){
    const cells=new Map<number,Point[]>();
    const stride=Math.ceil(w/size)+2;
    const cell=(p:Point)=>Math.floor(p.x/size)+Math.floor(p.y/size)*stride;
    function add(p:Point){
        if(p.x<0||p.x>w||p.y<0||p.y>h)return;
        const id=cell(p),bucket=cells.get(id);
        if(bucket)bucket.push(p);
        else cells.set(id,[p]);
    }
    function margin(p:Point){
        let distance=Math.min(size,p.x,w-p.x,p.y,h-p.y);
        for(const b of tools){
            const outside=Math.max(b.x-p.x,p.x-b.x-b.w,b.y-p.y,p.y-b.y-b.h);
            distance=Math.min(distance,outside);
        }
        return distance;
    }
    function clearance(p:Point){
        let distance=margin(p);
        if(distance<=0)return distance;
        const id=cell(p);
        for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
            const bucket=cells.get(id+y*stride+x);
            if(bucket)for(const q of bucket)distance=Math.min(distance,near(p,q));
        }
        return distance;
    }
    return {add,margin,clearance};
}

// Draw in CSS coordinates above the WebGL surface. Helpers never enter the
// 3D scene, so they cannot change fit, shadows, picking or exported pixels.
export class PoseOverlay {
    private readonly canvas:HTMLCanvasElement;
    private readonly camera:PerspectiveCamera;
    readonly editor:PoseEditor;
    private readonly dom=svg('svg',{'aria-hidden':'true',class:'pose-overlay'});
    private readonly index=document.createElement('details');
    private readonly summary=document.createElement('summary');
    private readonly count=document.createElement('span');
    private readonly search=document.createElement('input');
    private readonly names=document.createElement('div');
    private visible=new Map<string,Link>();
    private links:Link[]=[];
    private readonly handles={basic:new Map<string,Handle>(),extended:new Map<string,Handle>(),full:new Map<string,Handle>()};
    private readonly tools:Box[]=[];
    private tree?:Map<string,string[]>;
    private scale=1;
    private bridge?:[Point,Point];
    private hover?:Link;
    private drag?:Drag;
    constructor(editor:PoseEditor,canvas:HTMLCanvasElement,camera:PerspectiveCamera){
        this.editor=editor;
        this.canvas=canvas;
        this.camera=camera;
        this.index.className='pose-names';
        this.index.hidden=true;
        this.summary.title='查看全部可见端点名并选择骨骼';
        this.summary.append('端点',this.count);
        this.search.type='search';
        this.search.placeholder='筛选可见端点';
        this.search.setAttribute('aria-label',this.search.placeholder);
        this.search.addEventListener('input',this.list);
        this.index.addEventListener('toggle',this.list);
        this.index.addEventListener('keydown',event=>{
            if(event.key==='Escape'&&this.index.open){
                event.stopPropagation();
                this.index.open=false;
                this.summary.focus({preventScroll:true});
            }
        });
        this.index.append(this.summary,this.search,this.names);
        canvas.parentElement!.append(this.dom,this.index);
        canvas.addEventListener('pointerleave',this.leave);
    }
    get dragging(){return !!this.drag}
    private label(name:string){
        const {rigMode,rig,labels}=this.editor;
        const role=rigMode!=='full'&&rig.roles.get(name);
        if(role&&rigMode==='basic'&&!labels)return rigLabels[role];
        return role?rigLabels[role]+' · '+boneLabel(name):boneLabel(name);
    }
    private distal(name?:string){
        const {rigMode,rig}=this.editor;
        return rigMode!=='full'&&name!==undefined&&/(Wrist|Ankle)$/.test(rig.roles.get(name)??'');
    }
    // An exact overlap can leave no free label positions even at maximum
    // zoom. Keep a separate, searchable list of *projected* endpoints. It
    // remains available when the hierarchy inspector is collapsed on touch.
    private list=()=>{
        if(!this.index.open){this.search.value='';this.names.replaceChildren();return}
        const content=document.createDocumentFragment();
        const query=this.search.value.trim().toLowerCase();
        for(const {name} of this.editor.visibleHierarchy){
            const link=this.visible.get(name);
            const label=this.label(name);
            if(!link||!label.toLowerCase().includes(query))continue;
            const button=document.createElement('button');
            button.type='button';
            button.dataset.endpoint=name;
            button.textContent=label;
            if(this.editor.selected?.joint===name)button.setAttribute('aria-current','true');
            button.onclick=()=>{
                this.index.open=false;
                this.summary.focus({preventScroll:true});
                this.editor.choose(name);
            };
            content.appendChild(button);
        }
        if(!content.childElementCount)content.append('没有匹配的端点');
        this.names.replaceChildren(content);
    };
    private leave=()=>{
        if(this.hover && !this.drag){this.hover=undefined;this.paint();this.canvas.style.cursor=''}
    };
    draw(){
        const {camera,editor,canvas}=this,w=canvas.clientWidth,h=canvas.clientHeight;
        if(!w || !h)return;
        const points=new Map<string,Vector3>();
        const project=(p:Vector3)=>{
            p.project(camera);
            return p.set((p.x+1)*w/2,(1-p.y)*h/2,p.z);
        };
        const tree=editor.visibleChildren,changed=tree!==this.tree;
        this.tree=tree;
        this.scale=limit(Math.min(w/1050,h/750),1,1.65);
        this.dom.dataset.mode=editor.rigMode;
        for(const key of tree.keys()){
            const p=project(new Vector3().setFromMatrixPosition(editor.nodes.get(key)!.matrixWorld));
            if(Number.isFinite(p.x+p.y+p.z)&&p.z>=-1&&p.z<=1)points.set(key,p);
        }
        // If upper and lower body are siblings, draw only a visual seam.
        // It never becomes a pick target or an artificial solver link.
        const {hips,spine,chest}=editor.rig.mapping;
        const waist=spine??chest;
        this.bridge=undefined;
        if(editor.rigMode!=='full'&&hips&&waist&&points.has(hips)&&points.has(waist)
            &&!tree.get(hips)?.includes(waist)&&!tree.get(waist)?.includes(hips)){
            this.bridge=[points.get(hips)!,points.get(waist)!];
        }
        this.links=[];
        const linked=new Set<string>();
        const handles:{joint:string;a:Vector3;depth:number}[]=[];
        for(const [joint,a] of points){
            const node=editor.nodes.get(joint)!;
            const depth=new Vector3().setFromMatrixPosition(node.matrixWorld).distanceTo(camera.position);
            let longest=0;
            for(const end of tree.get(joint)!){
                const b=points.get(end);
                if(!b || near(a,b)<2)continue;
                if(Math.max(a.x,b.x)<0 || Math.min(a.x,b.x)>w || Math.max(a.y,b.y)<0 || Math.min(a.y,b.y)>h)continue;
                this.links.push({joint,end,a,b,depth});
                linked.add(end);
                longest=Math.max(longest,near(a,b));
            }
            // In a simplified rig the wrist/ankle is the two-link target.
            // A second fake handle at its pivot would steal that drag.
            const selected=editor.selected?.joint===joint,extra=editor.added.has(joint);
            if(editor.rigMode!=='full'&&linked.has(joint)&&!selected&&!extra&&
                (this.distal(joint)||editor.rig.roles.has(joint)&&tree.get(joint)!.length>0))continue;
            if((!longest||selected&&editor.selected?.end===undefined||(selected||extra)&&longest<10*this.scale)
                &&a.x>=0&&a.x<=w&&a.y>=0&&a.y<=h)handles.push({joint,a,depth});
        }
        // Fan out coincident endpoints in screen space, then store their
        // directions in bone space. The handle follows the joint through
        // rotations, undo and orbit without adding nodes to the model.
        // Measure the actual controls once, in the same CSS coordinates as
        // the projected pivots. The SVG remains transparent to pointer events.
        if(this.index.hidden===editor.labels)this.index.hidden=!editor.labels;
        const rect=canvas.getBoundingClientRect();
        this.tools.length=0;
        for(const tool of canvas.parentElement!.parentElement!.querySelectorAll('.viewport-actions,.camera-ball,.pose-names')){
            const box=tool.getBoundingClientRect();
            if(box.width&&box.height)this.tools.push({x:box.x-rect.x,y:box.y-rect.y,w:box.width,h:box.height});
        }
        const occupied=occupancy(w,h,17*this.scale,this.tools),stored=this.handles[editor.rigMode];
        for(const p of points.values())occupied.add(p);
        // Keep existing handles steady when another bone is added.
        handles.sort((a,b)=>Number(stored.has(b.joint))-Number(stored.has(a.joint)));
        for(const {joint,a,depth} of handles){
            const node=editor.nodes.get(joint)!;
            const old=stored.get(joint);
            const projected=project(old?node.localToWorld(old.axis.clone()):editor.endpoint({joint}));
            const angle=near(projected,a)>1?Math.atan2(projected.y-a.y,projected.x-a.x):-Math.PI/2;
            const span=editor.rigMode==='full'?22:28;
            let radius=old?.radius??span;
            const tip=(r:number,theta:number)=>({x:a.x+r*this.scale*Math.cos(theta),y:a.y+r*this.scale*Math.sin(theta)});
            let b=tip(radius,angle);
            // Orbit and resize may move a cached tip under a toolbar. Keep
            // its direction until blocked, and never reflow a captured drag
            // or rearrange handles to follow the transient endpoint menu.
            const place=!old||near(projected,a)<1||!this.drag&&!this.index.open&&
                (occupied.margin(b)<8*this.scale||changed&&occupied.clearance(b)<7*this.scale);
            if(place){
                let best=-Infinity;
                for(let ring=0;ring<3&&best<10*this.scale;ring++){
                    const count=12+ring*8;
                    for(let k=0;k<count;k++){
                        const theta=angle+(k%2?1:-1)*Math.ceil(k/2)*2*Math.PI/count;
                        const candidate=tip(span+ring*14,theta);
                        const clearance=occupied.clearance(candidate);
                        if(clearance>best){best=clearance;b=candidate;radius=span+ring*14}
                        if(best>=16*this.scale)break;
                    }
                }
            }
            const handle=new Vector3(b.x*2/w-1,1-b.y*2/h,a.z).unproject(camera);
            if(place)stored.set(joint,{axis:node.worldToLocal(handle.clone()),radius});
            this.links.push({joint,a,b,depth,handle});
            occupied.add(b);
        }
        if(this.hover)this.hover=this.links.find(link=>sameSegment(this.hover,link));
        this.visible.clear();
        if(editor.labels)for(const link of this.links){
            const {a,b,joint,end}=link;
            if(a.x>=0&&a.x<=w&&a.y>=0&&a.y<=h&&this.visible.get(joint)?.joint!==joint)
                this.visible.set(joint,link);
            if(end!==undefined&&b.x>=0&&b.x<=w&&b.y>=0&&b.y<=h&&!this.visible.has(end))
                this.visible.set(end,link);
        }
        this.index.hidden=!this.visible.size;
        if(this.index.hidden)this.index.open=false;
        if(this.index.open)this.list();
        this.paint();
    }
    // Reserve the middle of the viewport for dragging. Ordered gutters keep
    // bent limbs readable even if the elbow and wrist project over the chest.
    private gutters(labels:Map<string,Point>,w:number,h:number,tools:Box[]){
        const slots=new Map<string,Point&{label:string}>();
        if(this.editor.rigMode!=='basic'||!labels.size)return slots;
        const entries=[...labels].filter(([name,p])=>this.editor.rig.roles.has(name)&&p.x>=0&&p.y>=0&&p.x<=w&&p.y<=h)
            .sort((a,b)=>a[1].y-b[1].y);
        const xs=this.links.flatMap(l=>[l.a.x,l.b.x]);
        const left=Math.min(...xs)-13,right=Math.max(...xs)+13;
        const torso=this.editor.rig.mapping.chest??this.editor.rig.mapping.spine;
        const center=this.links.find(l=>l.joint===torso)?.a.x??(left+right)/2;
        const sides:[typeof entries,typeof entries]=[[],[]];
        for(const entry of entries){
            const x=entry[1].x;
            const first=Math.abs(x-center)<5?sides[0].length<=sides[1].length:x<center;
            sides[first?0:1].push(entry);
        }
        if(w<370&&entries.length>6){
            // On phones the controls can consume almost half of one column.
            // Pack short role labels into the remaining space and put the
            // full original names in the searchable endpoint list.
            const columns=[left-36,right].map((x,i)=>{
                const rows:number[]=[];
                x=limit(x+(i?-5:5),3,w-39);
                for(let y=3;y+22<=h;y++){
                    if(touches(tools,x,y,36))continue;
                    rows.push(y);
                    y+=21;
                }
                return {x,rows};
            });
            for(const i of [0,1]){
                const other=sides[1-i],side=sides[i];
                while(side.length>columns[i].rows.length&&other.length<columns[1-i].rows.length){
                    side.sort((a,b)=>Math.abs(b[1].x-center)-Math.abs(a[1].x-center));
                    other.push(side.pop()!);
                }
            }
            sides.forEach((side,i)=>{
                const {x,rows}=columns[i];
                const spare=Math.max(0,rows.length-side.length);
                side.sort((a,b)=>a[1].y-b[1].y);
                const k=limit(Math.round(((side[0]?.[1].y??0)-rows[0]-9)/22),0,spare);
                side.forEach(([name],j)=>{
                    const y=rows[k+j];
                    if(y!==undefined)slots.set(name,{x,y,label:rigLabels[this.editor.rig.roles.get(name)!]});
                });
            });
            return slots;
        }
        sides.forEach((side,i)=>{
            const space=(i?w-right:left)-4;
            if(space<38||side.length*23>h-8)return;
            const ys=side.map(([,p])=>p.y-9);
            // Share displacement between neighboring labels instead of
            // pushing a run of ten close labels below the model.
            for(let k=1;k<ys.length;k++)ys[k]=Math.max(ys[k],ys[k-1]+23);
            const shift=ys.reduce((n,y,j)=>n+y-side[j][1].y+9,0)/Math.max(1,ys.length);
            const offset=limit(shift,ys[ys.length-1]+23-h,ys[0]-3);
            side.forEach(([key],j)=>{
                const role=this.editor.rig.roles.get(key)!;
                const full=this.label(key);
                const label=textWidth(full)<=space?full:rigLabels[role];
                const width=textWidth(label),x=i?right:left-width,y=ys[j]-offset;
                if(!touches(tools,x,y,width))slots.set(key,{label,x,y});
            });
        });
        return slots;
    }
    private paint(){
        const {editor,links,hover,canvas}=this;
        const selected=editor.selected,chain=selected && editor.ik?new Set(editor.chain(selected)):undefined;
        const parents=chain&&new Set(editor.ancestors(selected!.joint));
        this.dom.dataset.dragging=String(!!this.drag);
        const content=document.createDocumentFragment();
        if(this.bridge){
            const [a,b]=this.bridge;
            content.append(svg('path',{class:'pose-bridge',d:'M'+a.x+' '+a.y+'L'+b.x+' '+b.y}));
        }
        const highlighted:SVGGElement[]=[];
        const locks=new Map<string,Point>();
        const labels=new Map<string,Point>();
        const remember=(link:Link)=>{
            labels.set(link.joint,link.a);
            if(link.end!==undefined)labels.set(link.end,link.b);
        };
        const focused=links.find(l=>sameSegment(selected,l))??links.find(l=>l.joint===selected?.joint);
        const over=links.find(l=>sameSegment(hover,l));
        if(focused&&(!over||editor.labels||editor.rigMode!=='basic'))remember(focused);
        if(over)remember(over);
        const boxes=this.tools.slice();
        const reserve=(p:Point)=>{
            const r=7*this.scale;
            boxes.push({x:p.x-r,y:p.y-r,w:r*2,h:r*2});
        };
        if(editor.labels&&!this.drag)for(const l of links)if(editor.added.has(l.joint))remember(l);
        for(const l of links){
            const {joint,end,a,b}=l;
            const active=l===focused || l===over;
            const connected=chain?.has(joint) && (l===focused || end!==undefined && (chain.has(end) || parents?.has(end)));
            const distal=this.distal(end);
            const extra=editor.added.has(joint);
            if(active||extra&&editor.added.size<=18){reserve(a);reserve(b)}
            if(editor.locked.has(joint))locks.set(joint,a);
            if(end!==undefined&&editor.locked.has(end))locks.set(end,b);
            const group=svg('g',{'data-joint':joint,'data-end':end??'','data-kind':end===undefined?'handle':'bone',
                'data-role':editor.rig.roles.get(joint)??'','data-target':end!==undefined?editor.rig.roles.get(end)??'':'',
                'data-extra':Number(extra),
                'data-active':l===focused?'selected':l===over?'hover':connected?'chain':''});
            const radius=(active?4:editor.rigMode==='full'?2.3:3.2)*this.scale;
            const target=distal||l.handle&&(extra||active);
            group.append(svg('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y}),
                svg('circle',{cx:a.x,cy:a.y,r:radius}),
                svg('circle',{cx:b.x,cy:b.y,r:target?5.5*this.scale:radius,class:target?'pose-target':''}));
            if(active || connected)highlighted.push(group);
            else content.appendChild(group);
            if(editor.labels&&!this.drag)remember(l);
        }
        content.append(...highlighted);
        for(const [key,p] of locks){
            const lock=svg('g',{'data-locked':key,transform:'translate('+p.x+' '+p.y+')'});
            lock.append(svg('path',{d:'M-3,-1 V-4 A3,3 0 0 1 3,-4 V-1',fill:'none',stroke:'#ffd38c','stroke-width':2}),
                svg('rect',{x:-5,y:-2,width:10,height:8,rx:2,fill:'#ffd38c',stroke:'#4b311b'}),
                svg('circle',{cx:0,cy:2,r:1.4,fill:'#4b311b'}));
            content.append(lock);
        }
        const w=canvas.clientWidth,h=canvas.clientHeight;
        const labelContent=document.createDocumentFragment();
        let shown=0;
        const slots=this.gutters(labels,w,h,boxes);
        // Dense rigs can have hundreds of visible names. Reserve room for
        // moving the model, with every name still available in the index.
        const capacity=Math.min(44,Math.max(editor.rigMode==='basic'?19:7,Math.ceil(w*h/28000)));
        for(const [key,p] of labels){
            if(shown>=capacity)break;
            const slot=slots.get(key);
            const role=editor.rig.roles.get(key);
            let label=slot?.label??(editor.rigMode==='basic'&&w<370&&role?rigLabels[role]:this.label(key));
            if(this.drag&&key===focused?.joint){
                if(editor.locked.has(key))label+=' · 已锁定';
                else if(editor.limits&&!editor.ik&&role?.endsWith('Knee')){
                    const knee=editor.knee(key);
                    if(knee)label+=this.drag.knee?' · 转向 '+Math.round(knee.turn)+'°':' · 侧摆 '+Math.round(knee.side)+'°';
                }
            }
            const width=Math.min(w-8,textWidth(label));
            if(width<=0 || p.x<0 || p.y<0 || p.x>w || p.y>h)continue;
            let placed=false;
            const offsets=p.x>w/2?[12,-width-12]:[-width-12,12];
            for(const dy of [slot?slot.y-p.y:-24,6,-46,28,-68,50,-90,72,-112,94]){
                for(const offset of slot?[slot.x-p.x]:offsets){
                    const x=limit(p.x+offset,3,w-width-3),y=limit(p.y+dy,3,h-23);
                    if(touches(boxes,x,y,width))continue;
                    const selected=key===focused?.joint||key===focused?.end;
                    const g=svg('g',{class:'pose-label','data-name':key,'data-focus':+selected});
                    const text=svg('text',{x:x+6,y:y+13});
                    text.textContent=label;
                    if(width===w-8){text.setAttribute('textLength',String(width-12));text.setAttribute('lengthAdjust','spacingAndGlyphs')}
                    content.appendChild(svg('path',{class:'pose-leader',d:'M'+p.x+' '+p.y+'L'+limit(p.x,x,x+width)+' '+(y+9)}));
                    g.append(svg('rect',{x,y,width,height:19,rx:2}),text);
                    labelContent.appendChild(g);
                    boxes.push({x,y,w:width,h:19});
                    shown++;
                    placed=true;
                    break;
                }
                if(placed)break;
            }
        }
        content.append(labelContent);
        const count=' '+shown+' / '+this.visible.size;
        if(editor.labels&&count!==this.count.textContent)this.count.textContent=count;
        this.dom.replaceChildren(content);
    }
    private hit(event:PointerEvent){
        // An inspector action can invalidate the projected tree between frames.
        if(this.tree!==this.editor.visibleChildren)this.draw();
        const rect=this.canvas.getBoundingClientRect();
        const p={x:event.clientX-rect.left,y:event.clientY-rect.top};
        const touch=event.pointerType==='touch';
        const radius=(touch?17:9)*this.scale,line=(touch?11:5.5)*this.scale;
        let best=Infinity;
        let pick:Link|undefined;
        // Points compete by distance in CSS pixels. A segment running under
        // an endpoint cannot win by being slightly closer to the camera.
        for(const l of this.links){
            const {a,b}=l,dx=b.x-a.x,dy=b.y-a.y;
            const t=limit(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy),0,1);
            const distance=near(p,{x:a.x+t*dx,y:a.y+t*dy});
            const endpoint=near(p,b);
            if(distance>line&&endpoint>radius)continue;
            const score=(endpoint<=radius?endpoint:radius+1+distance)+Math.min(.05,l.depth*.001)
                -(sameSegment(this.editor.selected,l)?.35:0)-(l.handle?.25:0);
            if(score<best){best=score;pick=l}
        }
        return pick;
    }
    down(event:PointerEvent,allowTurn:boolean){
        this.index.open=false;
        if(this.drag)return true;
        const link=this.hit(event);
        if(!link)return false;
        // The canvas intercepts pointerdown before OrbitControls. Preserve
        // the normal blur of a search field or numeric edit so selecting a
        // joint can reveal its row and keyboard shortcuts target the pose.
        const active=document.activeElement;
        if(active instanceof HTMLElement&&active.matches('input,select,textarea,[contenteditable=true]'))active.blur();
        const {editor}=this,{joint,end}=link;
        // Explicit modifier bindings have priority over the optional FK
        // gesture. Touch and keyboards without Alt use the knee controls.
        const knee=allowTurn&&event.pointerType!=='touch'&&event.altKey&&!event.shiftKey&&!event.metaKey&&!event.ctrlKey
            &&!editor.ik&&editor.limits&&editor.rig.roles.get(joint)?.endsWith('Knee')&&editor.knee(joint);
        const turn=knee&&!knee.locked?knee.turn:undefined;
        if(turn!==undefined)editor.select({joint,end});
        else if(!editor.begin({joint,end},link.handle))return false;
        const origin=this.editor.endpoint(link),camera=this.camera;
        const normal=camera.getWorldDirection(new Vector3());
        const depth=origin.clone().sub(camera.position).dot(normal);
        const unit=2*depth*Math.tan(camera.fov*Math.PI/360)/(camera.zoom*this.canvas.clientHeight);
        this.drag={origin,normal,id:event.pointerId,x:event.clientX,y:event.clientY,
            threshold:event.pointerType==='touch'?3:1.5,
            knee:turn===undefined?undefined:{name:joint,start:turn,sign:normal.z>=0?-1:1},
            right:new Vector3(unit,0,0).applyQuaternion(camera.quaternion),
            up:new Vector3(0,unit,0).applyQuaternion(camera.quaternion)};
        this.canvas.setPointerCapture(event.pointerId);
        this.canvas.style.cursor=editor.locked.has(joint)&&!editor.ik?'not-allowed':this.drag.knee?'ew-resize':'grabbing';
        this.hover=link;
        this.paint();
        return true;
    }
    move(event:PointerEvent){
        const d=this.drag;
        if(!d){
            if(event.buttons || event.pointerType==='touch')return;
            const l=this.hit(event);
            if(this.hover!==l){
                this.hover=l;
                this.canvas.style.cursor=l?'grab':'';
                this.paint();
            }
            return;
        }
        if(d.id!==event.pointerId)return;
        if(Math.hypot(event.clientX-d.x,event.clientY-d.y)<d.threshold)return;
        d.threshold=0;
        if(d.knee){
            this.editor.previewKnee(d.knee.name,{turn:d.knee.start+d.knee.sign*(event.clientX-d.x)*.2});
            return;
        }
        const goal=d.origin.clone().addScaledVector(d.right,event.clientX-d.x).addScaledVector(d.up,d.y-event.clientY);
        this.editor.move(goal,d.normal);
    }
    release(event?:Event){
        const d=this.drag;
        if(!d || event && 'pointerId' in event && event.pointerId!==d.id)return false;
        this.drag=undefined;
        if(event?.type==='pointerup')this.editor.finish();
        else this.editor.cancel();
        if(this.canvas.hasPointerCapture(d.id))this.canvas.releasePointerCapture(d.id);
        this.canvas.style.cursor='';
        this.hover=undefined;
        this.paint();
        return true;
    }
    dispose(){
        this.release();
        this.canvas.removeEventListener('pointerleave',this.leave);
        this.dom.remove();
        this.index.remove();
        this.canvas.style.cursor='';
    }
}
