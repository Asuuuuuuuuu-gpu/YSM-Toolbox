/** Minecraft formatting belongs to the model metadata, not the plain text controls. */
export function modelLabel(text:string){
    return text.replace(/§[a-z0-9]/gi,'').trim();
}

// Tab numbering compares title strings. Match the whitespace collapsed by the
// tab's single-line rendering without changing the author's original metadata.
export function modelTitle(name:string|undefined,entryLabel:string){
    return (modelLabel(name??'')||modelLabel(entryLabel)||'模型').replace(/[ \t\r\n\f]+/g,' ');
}
