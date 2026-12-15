import test from 'node:test';
import assert from 'node:assert/strict';
import {startShortcut} from '../src/startShortcuts.ts';

const key={code:'KeyO',ctrlKey:true,shiftKey:false,altKey:false,metaKey:false,isComposing:false,defaultPrevented:false};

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
