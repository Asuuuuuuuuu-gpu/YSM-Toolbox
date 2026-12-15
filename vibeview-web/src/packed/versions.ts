// Behaviour levels used by ModelOriginVersion, independent of the container layout.
const releases=[
    '0.0.0','1.2.0','2.2.1-snapshot','2.2.1-snapshot-3','2.2.1',
    '2.2.2-snapshot-3','2.2.2-snapshot-11','2.2.2-snapshot-14','2.2.2-snapshot-19','2.2.2',
    '2.2.3-snapshot','2.2.3-snapshot-6','2.2.3-snapshot-8','2.2.3-snapshot-11','2.2.3-snapshot-28',
    '2.3.0','2.4.2-snapshot-1','2.4.2-snapshot-5','2.4.2-snapshot-21','2.4.2-snapshot-32',
    '2.4.2-snapshot-35','2.4.2-snapshot-37','2.4.2-snapshot-39','2.4.2-snapshot-40','2.4.2-snapshot-41',
    '2.4.2-snapshot-45','2.5.0','2.5.2-snapshot-2','2.5.2','2.5.4-snapshot-2','2.5.4-snapshot-3',
    '2.6.0','2.7.0','3.0.0',
];
export const originName=(level:number)=>releases[level]??releases.at(-1)!;

function releaseKey(version:string){
    const match=/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([A-Za-z]+)(?:[.-]?(\d+))?.*)?$/i.exec(version.split('+')[0]);
    if(!match)throw Error('无法识别模型声明的模组版本 '+version);
    return [+match[1],+(match[2]??0),+(match[3]??0),match[4]?match[4].toLowerCase()==='snapshot'?1:0:2,+(match[5]??0)];
}
export function v3Origin(declared?:string){
    const key=releaseKey(declared?.trim()||'2.6.5');
    for(let i=releases.length-1;i>=0;i--){
        const expected=releaseKey(releases[i]);
        const k=expected.findIndex((n,j)=>key[j]!==n);
        if(k<0||key[k]>expected[k])return i;
    }
    return 0;
}
export const animationGroups=['','main','arm','extra','tac','','carryon','parcool','swem','slashblade','tlm',
    'fp_arm','immersive_melodies','irons_spell_books'];
export const groupKey=(key:string)=>key==='fp.arm'?'fp_arm':key==='iss'?'irons_spell_books':key;
