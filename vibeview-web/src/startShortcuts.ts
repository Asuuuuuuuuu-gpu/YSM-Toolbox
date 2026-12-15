type OpenKey=Pick<KeyboardEvent,'code'|'ctrlKey'|'shiftKey'|'altKey'|'metaKey'|'isComposing'|'defaultPrevented'>;

export function startShortcut(event:OpenKey){
    if(event.defaultPrevented||event.isComposing||event.code!=='KeyO')return;
    if(!event.ctrlKey||event.altKey||event.metaKey)return;
    return event.shiftKey?'folder':'file';
}
