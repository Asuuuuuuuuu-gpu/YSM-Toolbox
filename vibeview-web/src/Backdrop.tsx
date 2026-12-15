import {createContext,useContext,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {animatePlanes,createStream,maxPlanes} from './flight';

const Flights=createContext<ReturnType<typeof createStream>|null>(null);

// A single set of flights survives tab changes. Only the visible surface draws it.
export function FlightProvider({children}:{children:ReactNode}){
    const [stream]=useState(()=>createStream());
    return <Flights.Provider value={stream}>{children}</Flights.Provider>;
}

export function Backdrop(){
    const ref=useRef<HTMLDivElement>(null);
    const stream=useContext(Flights);
    useLayoutEffect(()=>{
        if(stream&&ref.current)return animatePlanes(ref.current,stream);
    },[stream]);
    return <div className="mast-mask" ref={ref} aria-hidden="true">
        <svg viewBox="0 0 1200 1100" preserveAspectRatio="none">
            {Array.from({length:maxPlanes},(_,i)=><polygon key={i}/>)}
        </svg>
    </div>;
}
