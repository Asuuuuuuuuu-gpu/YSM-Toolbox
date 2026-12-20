import type {Notice} from './FeedbackNotice';
import type {saveOutput} from './exportShared';

export type SaveState=Awaited<ReturnType<typeof saveOutput>>['state'];

// A download request does not confirm a write. Preserve any loss or partial
// result in the same notice, including when retrying a prepared file.
export function outputNotice(notice:Notice|undefined,state:SaveState,subject:string,caution?:string){
    if(state==='cancelled')return;
    if(caution)notice?.('warning',(state==='saved'?'已保存，':'已请求下载，')+caution);
    else notice?.('success',state==='saved'?subject+'已保存':'已请求下载'+subject);
}

// Keep paths, model-provided names and service diagnostics in the dialog.
export function exportError(reason:unknown,fallback:string){
    const text=reason instanceof Error?reason.message:String(reason);
    if(text.includes('不完整文件'))return '保存中断，请检查文件是否完整';
    if(text.includes('剩余空间'))return '文件保存失败';
    if(/文件权限|没有权限|拒绝访问/.test(text))return '文件访问被拒绝';
    if(/已变化|已更换|已移动|重新扫描/.test(text))return '源文件已变化，请刷新后重试';
    if(text.includes('语言代码重复'))return '语言代码重复，请修改';
    if(text.includes('请填写语言代码'))return '请填写有效的语言代码';
    if(text.includes('重名'))return '文件或目录重名，请检查名称';
    if(text.includes('256 MiB'))return '文件大小超过 256 MiB 限制';
    if(text.includes('缺少文件'))return '缺少模型文件，请核对清单';
    if(text.includes('回读'))return '导出文件未通过回读校验';
    return fallback;
}
