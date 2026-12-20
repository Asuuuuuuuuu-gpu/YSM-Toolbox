// Compiled into the NSIS installer and uninstaller. No user-supplied manifest
// can select files to replace: its exact bytes must be pinned at build time.
using System;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Values=System.Collections.Generic.Dictionary<string,string>;

static class InstallFiles {
    const string App="YSMToolbox.exe", Manifest="SHA256SUMS.txt", Remove="Uninstall.exe", Label="YSM工具箱";
    const string Key=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\YSMToolbox";
    static readonly string Here=AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Sid=WindowsIdentity.GetCurrent().User.Value;
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    static readonly StringComparer Match=StringComparer.OrdinalIgnoreCase;
    static string Root, Work, Link, New, Old, Expected;
    static string AppPath {get{return Path.Combine(Root,App);}}
    static string Command {get{return "\""+Path.Combine(Root,Remove)+"\"";}}
    static string Info="", Message="";
    static int Code=1;

    static void Require(bool ok,string reason){
        if(!ok)throw new InvalidDataException(reason);
    }
    static bool Has(string path){
        try{
            var attr=File.GetAttributes(path);
            Require((attr&FileAttributes.ReparsePoint)==0,"路径中包含链接，已停止操作。 "+path);
            return true;
        }catch(FileNotFoundException){return false;}
        catch(DirectoryNotFoundException){return false;}
    }
    static void SafePath(string path){
        for(string item=path;item!=null;item=Path.GetDirectoryName(item))Has(item);
    }
    static string PathIn(string dir,string name){
        var result=Path.Combine(dir,name);
        SafePath(result);
        return result;
    }
    static void BeginJournal(string value){
        byte[] data=Encoding.UTF8.GetBytes(value);
        // A process exit in the middle of the first write must not leave a
        // truncated transaction in Work. No installed file is touched yet.
        string pending=Work+"."+Guid.NewGuid().ToString("N")+".pending";
        bool created=false;
        try{
            using(var file=new FileStream(pending,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                created=true;
                file.Write(data,0,data.Length);
                file.Flush(true);
            }
            Move(pending,State("staging"));
            created=false;
        }finally{
            if(created&&Has(pending))File.Delete(pending);
        }
    }
    static string Hash(Stream input){
        using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant();
    }
    static string Hash(string file){
        using(var input=File.OpenRead(file))return Hash(input);
    }
    static string Digest(byte[] data){
        using(var input=new MemoryStream(data))return Hash(input);
    }
    static string Fingerprint(byte[] bytes){
        var digest=Digest(bytes);
        Require(digest==Package.Digest||Package.Prior.ContainsKey(digest),"无法确认已安装版本或架构，文件清单不匹配。");
        return digest;
    }
    static Values Files(byte[] bytes,string uninstallHash){
        var result=new Values(Match);
        if(bytes==null)return result;
        string digest=Fingerprint(bytes);
        foreach(string line in Encoding.UTF8.GetString(bytes).Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries)){
            Require(line.Length>66 && line.Substring(64,2)=="  ","清单无效。");
            var name=line.Substring(66).Replace('/','\\');
            Require(!Path.IsPathRooted(name)&&!name.Contains(":")&&!name.Split('\\').Any(x=>x==""||x=="."||x==".."),"文件路径无效。");
            result.Add(name,line.Substring(0,64).ToLowerInvariant());
        }
        Require(result.ContainsKey(App)&&Regex.IsMatch(uninstallHash??"","^[0-9a-f]{64}$"),"缺少程序或卸载信息。");
        result.Add(Manifest,digest);
        result.Add(Remove,uninstallHash);
        return result;
    }
    static void Verify(string dir,Values files,bool exclusive){
        foreach(var pair in files){
            string path=PathIn(dir,pair.Key);
            Require(File.Exists(path),"缺少安装文件。 "+pair.Key);
            using(var stream=File.Open(path,FileMode.Open,FileAccess.Read,exclusive?FileShare.None:FileShare.Read))
                Require(Hash(stream)==pair.Value,"已安装文件与清单不一致。 "+pair.Key);
        }
    }
    static byte[] ReadManifest(string dir){
        string path=PathIn(dir,Manifest);
        Require(File.Exists(path)&&new FileInfo(path).Length<1024*1024,"未找到有效的受管文件清单。");
        byte[] bytes=File.ReadAllBytes(path);
        Fingerprint(bytes);
        return bytes;
    }
    static Version Host(string dir,out string version){
        string path=PathIn(dir,App);
        using(var reader=new BinaryReader(File.OpenRead(path))){
            reader.BaseStream.Position=60;
            reader.BaseStream.Position=reader.ReadUInt32();
            Require(reader.ReadUInt32()==0x4550 && reader.ReadUInt16()==(Package.Arch=="arm64"?0xaa64:0x8664),
                "宿主架构与安装包不符，请使用匹配的安装包。");
        }
        var info=FileVersionInfo.GetVersionInfo(path);
        Require(info.ProductName=="YSM Toolbox"&&info.OriginalFilename==App,"目标程序不是 YSM 工具箱。");
        version=info.ProductVersion;
        return new Version(info.FileMajorPart,info.FileMinorPart,info.FileBuildPart,info.FilePrivatePart);
    }

#if ISOLATED_TEST
    static string Record;
    static Values ReadRegistration(){
        return Has(Record)?Json.Deserialize<Values>(File.ReadAllText(Record)):null;
    }
    static void Register(Values values){
        Has(Record);
        if(values==null){File.Delete(Record);return;}
        File.WriteAllText(Record,Json.Serialize(values));
    }
    static void Inject(string point){
        if(Environment.GetEnvironmentVariable("YSM_INSTALL_TEST")=="fail-"+point)
            throw new InvalidOperationException("验收故障 "+point);
        if(Environment.GetEnvironmentVariable("YSM_INSTALL_TEST")=="exit-"+point)Environment.Exit(88);
    }
#else
    static readonly string[] fields={"DisplayName","DisplayVersion","InstallLocation","DisplayIcon","UninstallString",
        "QuietUninstallString","EstimatedSize","NoModify","NoRepair","YSMManifest","YSMUninstaller"};
    static RegistryKey User(){return RegistryKey.OpenBaseKey(RegistryHive.CurrentUser,RegistryView.Registry64);}
    static Values ReadRegistration(){
        using(var user=User())using(var key=user.OpenSubKey(Key)){
            if(key==null)return null;
            var values=new Values();
            foreach(string field in fields){
                object value=key.GetValue(field,null,RegistryValueOptions.DoNotExpandEnvironmentNames);
                if(value!=null)values[field]=value.ToString();
            }
            return values;
        }
    }
    static void Register(Values values){
        using(var user=User()){
            bool empty;
            using(var key=user.CreateSubKey(Key)){
                foreach(string field in fields){
                    string value;
                    if(values==null||!values.TryGetValue(field,out value))key.DeleteValue(field,false);
                    else if(field=="EstimatedSize"||field=="NoModify"||field=="NoRepair")
                        key.SetValue(field,int.Parse(value),RegistryValueKind.DWord);
                    else key.SetValue(field,value,RegistryValueKind.String);
                }
                key.Flush();
                empty=key.ValueCount==0 && key.SubKeyCount==0;
            }
            if(empty)user.DeleteSubKey(Key,false);
        }
    }
    static void Inject(string point){}
#endif

    static Values Registration(string uninstallHash){
        return new Values{
            {"DisplayName",Label},{"DisplayVersion",Package.Label},{"InstallLocation",Root},
            {"DisplayIcon",AppPath},{"UninstallString",Command},{"QuietUninstallString",Command+" /S"},
            {"EstimatedSize",Package.Size.ToString()},{"NoModify","1"},{"NoRepair","1"},
            {"YSMManifest",Package.Digest},{"YSMUninstaller",uninstallHash}
        };
    }
    static bool Field(Values values,string name,string expected){
        string actual;
        return values.TryGetValue(name,out actual)&&Match.Equals(actual,expected);
    }
    static void CheckRegistration(Values values){
        Require(Field(values,"DisplayName",Label)&&Field(values,"InstallLocation",Root)&&Field(values,"UninstallString",Command)
            &&Field(values,"DisplayIcon",AppPath),"当前用户的卸载记录、程序身份或安装位置不匹配。");
    }
    static void Shortcut(string path,bool create){
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
        dynamic link=shell.CreateShortcut(path);
        try{
            if(create){
                link.TargetPath=AppPath;
                link.WorkingDirectory=Root;
                link.IconLocation=AppPath+",0";
                link.Save();
            }else Require(Match.Equals((string)link.TargetPath,AppPath),"同名开始菜单快捷方式指向其他程序。");
        }finally{
            Marshal.FinalReleaseComObject(link);
            Marshal.FinalReleaseComObject(shell);
        }
    }
    static void Configure(string root){
        Root=Path.GetFullPath(root);
        Require(Match.Equals(Root,root)&&Path.GetFileName(Root)!="","安装路径无效。");
        SafePath(Root);
#if ISOLATED_TEST
        Require(Path.GetFileName(Root)=="isolated"&&File.ReadAllText(PathIn(Root,".ysm-test-marker"))=="isolated","缺少隔离测试标记。");
        Record=Root+".registration.json";
        Link=Root+".lnk";
#else
        // All previously shipped installers used this one current-user path.
        string allowed=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","YSMToolbox");
        Require(Match.Equals(Root,allowed),"请从当前用户原安装位置操作。");
        Link=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),Label+".lnk");
#endif
        SafePath(Link);
        Work=Root+".install";
        New=Path.Combine(Work,"new");
        Old=Path.Combine(Work,"old");
    }

    // A flushed journal is atomically renamed between phases. Each phase
    // can be re-entered after process termination. Its manifests are checked
    // against the same allowlist used for the installed program.
    public sealed class Transaction {
        public string User{get;set;}
        public string Destination{get;set;}
        public Values Registration{get;set;}
        public byte[] Before{get;set;}
        public byte[] After{get;set;}
        public string OldUninstall{get;set;}
        public string NewUninstall{get;set;}
        public bool HadLink{get;set;}
        public bool HadRoot{get;set;}
    }
    static string State(string name){return PathIn(Work,name+".json");}
    static void Advance(string from,string to){File.Move(State(from),State(to));}
    static void Move(string source,string target){
        SafePath(source);SafePath(target);
        Directory.CreateDirectory(Path.GetDirectoryName(target));
        File.Move(source,target);
    }
    static void Empty(string dir){
        if(Has(dir)&&Directory.Exists(dir)&&!Directory.EnumerateFileSystemEntries(dir).Any())Directory.Delete(dir);
    }
    static void Prune(string dir,Values files){
        var parents=new HashSet<string>(Match);
        foreach(var file in files.Keys){
            for(string p=Path.GetDirectoryName(file);!String.IsNullOrEmpty(p);p=Path.GetDirectoryName(p))parents.Add(p);
        }
        foreach(string p in parents.OrderByDescending(s=>s.Length))Empty(PathIn(dir,p));
    }
    static void Clean(string dir,Values files){
        foreach(string name in files.Keys){
            var path=PathIn(dir,name);
            if(Has(path))File.Delete(path);
        }
        Prune(dir,files);
        Empty(dir);
    }
    static void CheckFreshDirectory(){
        if(!Directory.Exists(Root))return;
        foreach(string path in Directory.EnumerateFileSystemEntries(Root)){
            Has(path);
#if ISOLATED_TEST
            if(Path.GetFileName(path)==".ysm-test-marker")continue;
#endif
            Require(Match.Equals(Path.GetFileName(path),"web")&&Directory.Exists(path),"安装目录已有未知内容。请将额外的文件或文件夹移出安装目录后重试，文件已保留。 "+path);
            foreach(string child in Directory.EnumerateFileSystemEntries(path)){
                Has(child);
                Require(Match.Equals(Path.GetFileName(child),"portraits")&&Directory.Exists(child),"目录中已有程序或其他文件。请将额外的文件或文件夹移出安装目录后重试，文件已保留。 "+child);
            }
        }
    }
    static void Rollback(Transaction job,Values before,Values after){
        // A missing staged file means it was moved into place. A file
        // without a backup that was already present belongs to the old copy.
        foreach(var item in after){
            var target=PathIn(Root,item.Key);
            if(Has(PathIn(New,item.Key))||!Has(target))continue;
            if(before.ContainsKey(item.Key)&&!Has(PathIn(Old,item.Key)))continue;
            Require(Hash(target)==item.Value,"恢复期间目标文件已改变，请保留备份。 "+target);
            Move(target,PathIn(New,item.Key));
        }
        foreach(var item in before.OrderBy(x=>x.Key==App)){
            string backup=PathIn(Old,item.Key);
            if(!Has(backup))continue;
            Require(Hash(backup)==item.Value,"备份内容发生变化。 "+item.Key);
            Move(backup,PathIn(Root,item.Key));
        }
        Verify(Root,before,false);
        Register(job.Registration);
        if(!job.HadLink && Has(Link)){Shortcut(Link,false);File.Delete(Link);}
        string saved=PathIn(Work,"menu.lnk");
        if(job.HadLink&&!Has(Link)&&Has(saved))File.Copy(saved,Link);
        Prune(Root,after);
        if(!job.HadRoot)Empty(Root);
    }
    static void Recover(){
        if(!Has(Work))return;
        if(Directory.Exists(Work)&&!Directory.EnumerateFileSystemEntries(Work).Any())return;
        var states=new[]{"staging","replacing","restored","done"}.Where(p=>Has(State(p))).ToArray();
        Require(states.Length==1,"暂存目录已被占用，请检查并保留其内容。 "+Work);
        string phase=states[0],path=State(phase);
        Require(new FileInfo(path).Length<2*1024*1024,"升级记录无效。");
        var job=Json.Deserialize<Transaction>(File.ReadAllText(path));
        Require(job!=null&&job.User==Sid&&job.Destination==Root,"升级记录所属用户或路径不符。");
        var before=Files(job.Before,job.OldUninstall);
        var after=Files(job.After,job.NewUninstall);
        Require((job.Before!=null||job.After!=null)&&(job.Registration!=null)==(job.Before!=null),"升级记录缺失。");
        if(job.Registration!=null)CheckRegistration(job.Registration);
        if(phase=="replacing"){
            Rollback(job,before,after);
            Advance(phase,"restored");phase="restored";
            Inject("restored");
        }
        if(phase=="done"){
            Verify(Root,after,false);
            foreach(var item in before){
                string backup=PathIn(Old,item.Key);
                if(Has(backup))Require(Hash(backup)==item.Value,"备份内容发生变化，已保留。 "+item.Key);
            }
            Prune(Root,before);
            Clean(Old,before);
        }else{
            // Before replacement and after rollback there can be empty
            // directories, but no files here belong to the installer.
            Prune(Old,before);
            Empty(Old);
        }
        Require(!Has(Old),"备份目录含有其他文件，已保留。请核对并移出额外文件后重试。 "+Old);
        Clean(New,after);
        string link=PathIn(Work,"menu.lnk");
        if(Has(link))File.Delete(link);
        Require(!Directory.EnumerateFileSystemEntries(Work).Any(item=>!Match.Equals(item,State(phase))),
            "暂存目录含有其他文件，请移出这些文件。 "+Work);
        File.Delete(State(phase));
        Empty(Work);
        Require(!Has(Work),"暂存目录含有其他文件，请移出这些文件。 "+Work);
        if(phase=="done" && job.After==null)Empty(Root);
    }

    static Transaction Inspect(bool uninstall){
        var reg=ReadRegistration();
        var job=new Transaction{User=Sid,Destination=Root,Registration=reg,HadRoot=Has(Root),HadLink=Has(Link)};
        if(job.HadLink)Shortcut(Link,false);
        if(reg==null){
            Require(!uninstall&&!Has(AppPath)&&!Has(Path.Combine(Root,Remove))&&!Has(Path.Combine(Root,Manifest))
                &&!job.HadLink,"未找到对应的当前用户安装记录，不能覆盖免安装版或同名文件。");
            CheckFreshDirectory();
            Info="将为当前用户安装 v"+Package.Label+"。";
            Expected="fresh";
            return job;
        }
        CheckRegistration(reg);
        string label;
        var current=Host(Root,out label);
        var next=new Version(Package.Number);
        Require(Field(reg,"DisplayVersion",label),"程序版本与当前用户安装记录不符。");
        if(!uninstall && current>next){Code=5;throw new InvalidDataException("已安装较新版本 v"+label+"，不能降级至 v"+Package.Label+"。");}
        var un=PathIn(Root,Remove);
        Require(File.Exists(un),"缺少原卸载程序，不能覆盖。");
        job.Before=ReadManifest(Root);
        job.OldUninstall=Hash(un);
        Expected=Fingerprint(job.Before);
        if(reg.ContainsKey("YSMManifest")||reg.ContainsKey("YSMUninstaller")){
            Require(Field(reg,"YSMManifest",Expected)&&Field(reg,"YSMUninstaller",job.OldUninstall),"安装清单或卸载程序已改变。");
        }else{
            var unInfo=FileVersionInfo.GetVersionInfo(un);
            Require(unInfo.ProductName==Label&&unInfo.ProductVersion==label,"无法确认原卸载程序身份。");
        }
        Verify(Root,Files(job.Before,job.OldUninstall),true);
        if(uninstall){Require(Expected==Package.Digest,"请使用当前安装目录的卸载程序。");return job;}
        if(current==next){Code=2;throw new InvalidDataException("当前已安装 v"+label+"，无需重复安装。");}
        string identified;
        if(!Package.Prior.TryGetValue(Expected,out identified))identified=label;
        Info="已检测到 v"+identified+"。点击安装即可升级到 v"+Package.Label+"，保留配置、立绘和模型。";
        return job;
    }

    static void Apply(Transaction job,bool uninstall){
        var payload=Path.Combine(Here,"payload");
        var before=Files(job.Before,job.OldUninstall);
        if(!uninstall){
            job.After=ReadManifest(payload);
            Require(Digest(job.After)==Package.Digest,"安装包清单不匹配。");
            job.NewUninstall=Hash(PathIn(payload,Remove));
        }
        var after=Files(job.After,job.NewUninstall);
        foreach(string name in after.Keys){
            var dest=PathIn(Root,name);
            Require(before.ContainsKey(name)||!Has(dest),"同名文件不属于旧版本，不能覆盖。 "+name);
        }
        Require(!Has(Work)||Directory.Exists(Work)&&!Directory.EnumerateFileSystemEntries(Work).Any(),"暂存目录已被占用。");
        Directory.CreateDirectory(Work);
        BeginJournal(Json.Serialize(job));
        try{
            if(job.HadLink)File.Copy(Link,PathIn(Work,"menu.lnk"));
            foreach(string name in after.Keys){
                var file=PathIn(New,name);
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                File.Copy(PathIn(payload,name),file);
            }
            Inject("staged");
            if(!uninstall){
                Verify(New,after,false);
                string label;
                Require(Host(New,out label)==new Version(Package.Number)&&label==Package.Label,"新程序版本不匹配。");
            }
            Advance("staging","replacing");
            foreach(string name in before.Keys.OrderBy(x=>x!=App)){
                Move(PathIn(Root,name),PathIn(Old,name));
                if(name==App)Inject("backup");
            }
            Verify(Old,before,false);
            foreach(string name in after.Keys.OrderBy(x=>x==App)){
                Move(PathIn(New,name),PathIn(Root,name));
                if(name==Manifest)Inject("replace");
            }
            Verify(Root,after,false);
            if(uninstall){
                if(Has(Link)){Shortcut(Link,false);File.Delete(Link);}
                Register(null);
            }else{
                if(!job.HadLink)Shortcut(Link,true);
                Register(Registration(job.NewUninstall));
            }
            Inject("register");
            Advance("replacing","done");
            Inject("committed");
        }catch{
            Recover();
            throw;
        }
        Recover();
    }
    [STAThread]
    static int Main(string[] args){
        try{
            Require(args.Length>=2,"安装参数无效。");
            Configure(args[1]);
            string name=@"Local\YSMToolbox-Install-"+Sid;
#if ISOLATED_TEST
            // Separate test directories must never block the user's installer.
            name+="-isolated-"+Digest(Encoding.UTF8.GetBytes(Root.ToUpperInvariant()));
#endif
            using(var mutex=new Mutex(false,name)){
                bool acquired;
                try{acquired=mutex.WaitOne(0);}catch(AbandonedMutexException){acquired=true;}
                Require(acquired,"另一个安装或卸载操作正在进行。");
                try{
                    Recover();
                    bool remove=args[0]=="uninstall";
                    var job=Inspect(remove);
                    if(remove)Apply(job,true);
                    else if(args[0]=="install"){
                        Require(args.Length==3&&args[2]==Expected,"安装位置或版本已变化，请重新启动安装程序。");
                        Apply(job,false);
                    }else Require(args[0]=="probe","不支持的安装操作。");
                    Code=0;
                }finally{mutex.ReleaseMutex();}
            }
        }catch(Exception ex){
            int error=ex.HResult & 65535;
            if(ex is IOException && (error==32||error==33)||ex is UnauthorizedAccessException){
                Code=4;
                Message="文件被占用或无法写入，请关闭工具箱并检查文件权限后重试。 ";
            }
            Message+=ex.Message;
        }
        var status="[Result]\r\nMessage="+Message.Replace('\r',' ').Replace('\n',' ')+"\r\nPlan="+Info+"\r\nExpected="+Expected+"\r\n";
        File.WriteAllText(Path.Combine(Here,"status.ini"),status,Encoding.Unicode);
#if ISOLATED_TEST
        if(Environment.GetEnvironmentVariable("YSM_INSTALL_LOG")=="1"&&Root!=null&&Path.GetFileName(Root)=="isolated"){
            SafePath(Root+".check.log");
            File.AppendAllText(Root+".check.log",Code+" "+Message+" "+Info+Environment.NewLine);
        }
#endif
        return Code;
    }
}
