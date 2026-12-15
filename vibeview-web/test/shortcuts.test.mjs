import test from 'node:test';
import assert from 'node:assert/strict';
import {shortcutCode,startShortcut} from '../src/shortcuts.ts';

const key={code:'KeyO',key:'o',location:0,ctrlKey:true,shiftKey:false,altKey:false,metaKey:false,isComposing:false,defaultPrevented:false};

test('missing scan codes on WebView2 fall back to keys, preserving physical layouts and modifier sides',()=>{
    for(const [key,expected] of [['f','KeyF'],['F','KeyF'],['w','KeyW'],['c','KeyC'],[' ','Space'],['Shift','ShiftLeft'],['Escape','Escape']]){
        assert.equal(shortcutCode({key,code:'',location:0}),expected);
        assert.equal(shortcutCode({key,code:'Unidentified',location:0}),expected);
    }
    assert.equal(shortcutCode({key:'Control',code:'',location:2}),'ControlRight');
    assert.equal(shortcutCode({key:'f',code:'KeyD',location:0}),'KeyD');
    assert.equal(startShortcut({...key,code:''}),'file');
});

test('Ctrl+O opens the model picker and Ctrl+Shift+O the folder picker',()=>{
    assert.equal(startShortcut(key),'file');
    assert.equal(startShortcut({...key,shiftKey:true}),'folder');
});

test('leave plain letters, other modifiers and other shortcuts alone',()=>{
    for(const change of [{ctrlKey:false},{altKey:true},{metaKey:true},{code:'KeyS'}]){
        assert.equal(startShortcut({...key,...change}),undefined);
    }
});

test('leave IME input and handled keystrokes alone',()=>{
    for(const change of [{isComposing:true},{defaultPrevented:true}]){
        assert.equal(startShortcut({...key,...change}),undefined);
    }
});
