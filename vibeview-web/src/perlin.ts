// Match AdditionalMathBuiltins -> LWJGL STBPerlin.stb_perlin_noise3_seed.
// Lattice constants measured from LWJGL 3.3.1. At integer lattice points
// the three derivatives are exactly the selected unit-gradient components.
const permutation=new Uint8Array([
    23,125,161,52,103,117,70,37,247,101,203,169,124,126,44,123,
    152,238,145,45,171,114,253,10,192,136,4,157,249,30,35,72,
    175,63,77,90,181,16,96,111,133,104,75,162,93,56,66,240,
    8,50,84,229,49,210,173,239,141,1,87,18,2,198,143,57,
    225,160,58,217,168,206,245,204,199,6,73,60,20,230,211,233,
    94,200,88,9,74,155,33,15,219,130,226,202,83,236,42,172,
    165,218,55,222,46,107,98,154,109,67,196,178,127,158,13,243,
    65,79,166,248,25,224,115,80,68,51,184,128,232,208,151,122,
    26,212,105,43,179,213,235,148,146,89,14,195,28,78,112,76,
    250,47,24,251,140,108,186,190,228,170,183,139,39,188,244,246,
    132,48,119,144,180,138,134,193,82,182,120,121,86,220,209,3,
    91,241,149,85,205,150,113,216,31,100,41,164,177,214,153,231,
    38,71,185,174,97,201,29,95,7,92,54,254,191,118,34,221,
    131,11,163,99,234,81,227,147,156,176,17,142,69,12,110,62,
    27,255,0,194,59,116,242,252,19,21,187,53,207,129,64,135,
    61,40,167,237,102,223,106,159,197,189,215,137,36,32,22,5
]);
const directions=[
    [0,-1,-1],[-1,0,-1],[1,0,-1],[0,1,-1],[-1,-1,0],[1,-1,0],[-1,1,0],[1,1,0],[0,-1,1],[-1,0,1],[1,0,1],[0,1,1]
];
const gradient=new Uint8Array([
    1,8,9,7,0,6,2,8,4,8,0,6,11,3,10,1,
    11,2,6,9,4,3,8,3,7,11,10,6,9,5,1,11,
    1,0,8,3,6,7,10,1,9,7,0,2,6,10,5,11,
    11,3,10,8,8,5,9,1,8,6,1,5,5,2,0,9,
    9,10,2,8,7,6,6,7,1,2,8,11,10,3,4,6,
    5,11,11,8,3,0,9,0,0,5,2,3,4,10,5,10,
    8,3,4,5,2,4,2,3,9,4,10,3,0,5,8,0,
    6,0,3,10,8,10,0,7,10,0,10,7,7,7,1,2,
    3,10,6,4,0,9,4,10,5,8,6,4,7,6,11,7,
    2,1,11,1,7,10,2,3,11,5,4,0,0,11,7,5,
    10,11,4,7,7,3,2,6,5,5,10,9,2,7,6,4,
    0,8,9,9,8,2,8,11,4,11,6,11,8,2,8,0,
    3,1,9,2,9,8,6,4,1,7,5,3,0,5,2,6,
    4,0,1,1,5,6,1,4,7,11,6,6,9,7,2,3,
    0,0,7,5,1,7,3,11,4,9,1,6,0,6,7,1,
    8,7,0,9,3,4,5,4,9,8,1,8,11,10,2,9
]);

const f=Math.fround;
function fade(t:number){
    const polynomial=f(f(f(f(t*6)-15)*t)+10);
    return f(f(f(polynomial*t)*t)*t);
}
function mix(a:number,b:number,t:number){return f(a+f(f(b-a)*t))}
function dot(index:number,x:number,y:number,z:number){
    const [a,b,c]=directions[gradient[index&255]];
    return f(f(a*x+b*y)+c*z);
}
export function perlinNoise(seed:number,x:number,y=0,z=0){
    x=f(x);y=f(y);z=f(z);
    const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z);
    const dx=f(x-ix),dy=f(y-iy),dz=f(z-iz);
    const u=fade(dx),v=fade(dy),w=fade(dz);
    function column(hash:number,a:number,b:number){
        const i=permutation[hash&255]+iz;
        return mix(dot(i,a,b,dz),dot(i+1,a,b,f(dz-1)),w);
    }
    function plane(i:number,a:number){
        const j=permutation[(i+Math.trunc(seed))&255]+iy;
        return mix(column(j,a,dy),column(j+1,a,f(dy-1)),v);
    }
    return mix(plane(ix,dx),plane(ix+1,f(dx-1)),u);
}
