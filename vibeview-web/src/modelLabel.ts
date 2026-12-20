/** Minecraft formatting belongs to the model metadata, not the plain text controls. */
export function modelLabel(text:string){
    return text.replace(/§[a-z0-9]/gi,'').trim();
}
