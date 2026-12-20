const paths={
    rail:'M3 4h18v16H3ZM9 4v16m5-11 3 3-3 3',
    tag:'M3 3h8l10 10-8 8L3 11zM9 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    eyeOff:'M2 2l20 20M9 5.5C17 3 22 12 22 12l-2.5 3.5M5.5 8 2 12s5 9 14 6',
    bone:'M9 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 7l8 10',
    boneOff:'M2 22 22 2M9 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 7l2 3M14 14l2 3',
    unlocked:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0M12 14v3',
    lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
    mouse:'M5 9a7 7 0 0 1 14 0v6a7 7 0 0 1-14 0zM12 2v8M5 10h14',
    keyboard:'M2 5h20v14H2zM5 9h.1M9 9h.1M13 9h.1M17 9h.1M7 12h.1M11 12h.1M15 12h.1M8 15h8',
    camera:'M2 6h5l2-3h6l2 3h5v14H2zM16.5 12.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0',
    settings:'M9.3 4.2 10 2h4l.7 2.2L17 5.5l2.3-.5 2 3.5L19.8 10v4l1.5 1.5-2 3.5-2.3-.5-2.3 1.3L14 22h-4l-.7-2.2L7 18.5l-2.3.5-2-3.5L4.2 14v-4L2.7 8.5l2-3.5 2.3.5zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
    record:'M2.5 5h13v14h-13zM15.5 10l6-3v10l-6-3M11 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    open:'M4 20 20 4M5 4h15v15',
    chevron:'M5 9l7 7 7-7',
    contrast:'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM12 2v20m3-16v12m3-10v8',
    sidebar:'M2 4h20v16H2ZM15 4v16m-8-11 3 3-3 3',
    expand:'M2 4h20v16H2ZM15 4v16m-5-11-3 3 3 3',
    history:'M3 5v5h5M3.3 10a9 9 0 1 1 1.2 7M12 7v5l3.5 2',
    warning:'M10.4 4a1.85 1.85 0 0 1 3.2 0l8.25 14.3a1.85 1.85 0 0 1-1.6 2.7H3.75a1.85 1.85 0 0 1-1.6-2.7ZM12 9v5m0 3v.15',
    game:'M8 6h8c3.5 0 4.6 1.7 5.3 6.4l.7 4.1c.4 2.5-1.9 3.5-3.4 2.2L15.5 16h-7l-3.1 2.7c-1.5 1.3-3.8.3-3.4-2.2l.7-4.1C3.4 7.7 4.5 6 8 6ZM6 11h4M8 9v4m8-1h.1M18 10h.1',
    refresh:'M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5',
    sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5',
    moon:'M20 15a9 9 0 0 1-11-11 9 9 0 1 0 11 11Z',
    download:'M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5',
    play:'M7 3v18l14-9z',
    pause:'M7 4v16M17 4v16',
    fit:'M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6M9 9h6v6H9Z',
    tune:'M3 6h18M3 18h18M7 3v6M16 15v6M3 12h18M13 9v6',
    activity:'M2 12h4l4-8 4 16 4-8h4',
    pose:'M14 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM3 8l9 2 9-2M12 10v5m-6 6 6-6 6 6',
    debug:'M8 6 2 12l6 6m8-12 6 6-6 6M14 3l-4 18',
    image:'M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5M16 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
    home:'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
    folder:'M2 7V4h7l2 3h11v4M2 7v13h18l2-10H6L2 20',
    cube:'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10',
    arrow:'M4 12h16m-7-7 7 7-7 7',
    close:'M6 6l12 12M18 6 6 18',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
    ground:'M6 5h12l4 14H2L6 5ZM4 11h16M10 5 9 19M14 5l1 14',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    upload:'M12 16V3m-6 6 6-6 6 6M3 15v6h18v-6',
};

export function Icon({name}:{name:keyof typeof paths}){
    return <svg className="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={paths[name]}/></svg>
}

const mark=new URL('./mark.svg',import.meta.url).href;
export function ToolboxMark(){
    return <img className="toolbox-mark" src={mark} draggable="false" alt=""/>;
}
