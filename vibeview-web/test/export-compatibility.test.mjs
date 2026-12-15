import test from 'node:test';
import assert from 'node:assert/strict';
import {alternative,inspectExport,planFor,requestExport,ReviewRequired} from '../src/exportCompatibility.ts';
import {writeExport,exportModel} from '../src/exportModel.ts';

const clear={issues:[],confirmation:''};
const physics={issues:[{code:'physics',path:'配置/物理.json',name:'',field:'files.player.physics'}],confirmation:'1'.repeat(64)};
const timing={issues:[{code:'animation',path:'main.json',name:'idle',field:'anim_time_update'}],confirmation:'2'.repeat(64)};
const sample={mxc:clear,v3:physics};
const review=report=>({report});

test('choose a compatible format for the entire selection and leave source formats intact',()=>{
    const first=review(sample);
    const second=review({mxc:timing,v3:clear});
    assert.equal(alternative([first],'ysm-v3'),'mxc');
    assert.equal(alternative([second],'mxc'),'ysm-v3');
    assert.equal(alternative([first,second],'ysm-v3'),'ysm-v2');
    assert.equal(alternative([first,second],'mxc'),'ysm-v2');
    assert.equal(alternative([review({mxc:timing,v3:timing})],'mxc'),'ysm-v2');
    assert.equal(planFor(sample,'ysm-v3'),physics);
    for(const format of ['ysm-v1','ysm-v2'])assert.equal(planFor(sample,format),undefined);
});

test('check is separate from writing and fails closed on incomplete or unknown reports',async t=>{
    let report=sample;
    t.mock.method(globalThis,'fetch',async(url,{headers,signal,redirect})=>{
        assert.equal(url,'/api/export/check');
        assert.equal(headers,undefined);
        assert.equal(redirect,'error');
        assert(!signal.aborted);
        return Response.json(report);
    });
    const check=()=>inspectExport(new Blob(),new AbortController().signal);
    assert.deepEqual(await check(),report);
    for(const bad of [null,{}, {...physics,confirmation:''}, {...clear,confirmation:physics.confirmation},
        {...physics,issues:[{...physics.issues[0],code:'unknown'}]}]){
        report={mxc:clear,v3:bad};
        await assert.rejects(check(),/检查结果无效/);
    }
});

test('stale confirmation on download or desktop save returns an updated review instead of a file',async t=>{
    const body=new Blob();
    const signal=new AbortController().signal;
    const requests=[];
    t.mock.method(globalThis,'fetch',async(url,params)=>{
        requests.push({url,headers:params.headers});
        return Response.json(sample,{status:409});
    });
    const stale=e=>e instanceof ReviewRequired&&e.report.v3.confirmation===physics.confirmation;
    await assert.rejects(exportModel(body,'ysm-v3',signal),stale);
    await assert.rejects(writeExport({files:new Map([['ysm.json',new File(['{}'],'ysm.json')]])},
        {format:'ysm-v3',signal,output:{id:'dir'},name:'副本.ysm',confirmation:timing.confirmation}),stale);
    assert.deepEqual(requests[0],{url:'/api/export/ysm-v3',headers:{}});
    assert.deepEqual(requests[1].headers,{'X-YSM-Output':'dir','X-YSM-Name':encodeURIComponent('副本.ysm'),
        'X-YSM-Accept-Loss':timing.confirmation});
    await assert.rejects(requestExport(body,'ysm-v2',signal,physics.confirmation),/已失效/);
    await assert.rejects(requestExport(body,'ysm-v3',signal,'yes'),/已失效/);
    assert.equal(requests.length,2);
});

test('approved export does not propagate consent to the next attempt',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async(url,{headers})=>{
        calls.push(headers['X-YSM-Accept-Loss']);
        return new Response('ok');
    });
    for(const confirmation of [physics.confirmation,undefined]){
        await requestExport(new Blob(),'ysm-v3',new AbortController().signal,confirmation);
    }
    assert.deepEqual(calls,[physics.confirmation,undefined]);
});
