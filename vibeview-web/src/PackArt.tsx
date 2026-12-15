import {useEffect,useState} from 'react';

// A pack cover occupies all 52 × 90 units, including the nameplate.
export function PackArt({cover,archive=false}:{cover?:File;archive?:boolean}){
    const [image,setImage]=useState<{file:File;url:string}>();
    useEffect(()=>{
        if(!cover)return;
        const url=URL.createObjectURL(cover);
        setImage({file:cover,url});
        return ()=>URL.revokeObjectURL(url);
    },[cover]);
    return image && image.file===cover?
        <img className="pack-cover" alt="" src={image.url} onError={()=>setImage(undefined)}/>:
        <svg className={archive?'pack-default pack-archive':'pack-default'} viewBox="0 0 52 90" aria-hidden="true" shapeRendering="crispEdges">
            <path fill="#777d86" d="M0 0h52v90H0z"/>
            <path fill="#b7bdc5" d="M1 1h50v88H1z"/>
            {archive?<g>
                <path fill="#626d7a" d="M13 20h20v2h2v2h2v2h2v29H13z"/>
                <path fill="#eef3f8" d="M15 22h16v8h6v23H15z"/>
                <path fill="#c9d6e4" d="M15 48h20V30h2v23H15zM33 24h2v2h2v2h-4z"/>
                <path fill="#657e9a" d="M22 22h4v3h-4zm4 3h4v3h-4zm-4 3h4v3h-4zm4 3h4v3h-4zm-4 3h4v3h-4zm4 3h4v3h-4z"/>
                <path fill="#485563" fillRule="evenodd" d="M22 40h8v3h1v6H21v-6h1zm1 5v2h6v-2z"/>
                <path fill="#93bce4" d="M24 41h4v2h-4z"/>
            </g>:<g>
            <path fill="#8e949d" d="M10 25h13v2h3v2h16v23H10z"/>
            <path fill="#69717c" d="M10 25h13v2H12v9h-2zm13 2h3v2h-3zm3 2h16v7h-2v-5H26z"/>
            <path fill="#f6f7f8" d="M14 33h24v10H14z"/>
            <path fill="#737b86" d="M8 36h36v7h-1v6h-1v4H10v-4H9v-6H8z"/>
            <path fill="#cdd2d9" d="M10 38h32v5h-1v6h-1v2H12v-2h-1v-6h-1z"/>
            </g>}
            <path fill="#e2e5e9" d="M0 66h16v1h2v1h2v2h32v20H0z"/>
            <path fill="#f5f6f7" d="M0 66h16v1H1v22h50V71H20v-1h32v20H0z"/>
        </svg>;
}
