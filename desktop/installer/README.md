# Windows 安装、升级和卸载

在[发行版](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases)中选择与系统匹配的安装程序。Windows 10 / 11 x64 使用 `Windows-x64-Setup.exe` 结尾的文件。Windows 11 ARM64 使用 `Windows-arm64-Setup.exe` 结尾的文件并启用系统的 x64 仿真。安装向导使用系统 .NET Framework 4.5 或更高版本，按当前用户安装到 `%LOCALAPPDATA%\Programs\YSMToolbox`，在开始菜单增加「YSM工具箱」。无需管理员权限。

**使用 v0.2.2 安装程序升级**　关闭工具箱，登录原安装使用的 Windows 账户，运行同一架构的新版安装程序。核对向导显示的原版本、目标版本和安装位置，确认后点击「安装」。便携版请另解压到新目录。

正式版和预览版沿用同一个应用名称、程序目录、开始菜单入口和卸载记录，无法并排安装。v0.2.2 的[已知旧版清单](known-manifests.txt)包括 x64 和 ARM64 的 v0.2.1 正式版、v0.1.9、r2、RC3 和 2026-12-20 的三批 RC3 预览版，另含 x64 的 v0.1.9-fix 和 r2 目录测试版。同一版本的已知批次不会互相覆盖，重复运行同一安装程序会提示无需重装。已安装版本较新时禁止降级。未登记的构建、与清单不符的文件均会阻止替换。

**遇到问题时**　提示文件占用时关闭相关程序后点「重试」。安装目录、程序身份或清单不一致时会停止操作。请保留个人文件，检查是否误用了便携目录、替换了程序文件或使用了目录链接。升级中断时保留安装目录旁的 `YSMToolbox.install`，重新运行同一安装包。若替换尚未完成，助手会先恢复旧版，再次显示升级向导。若升级已完成，助手会校验新文件并清理备份，提示无需重复安装。若提示备份或目标文件已改变，请保留两处目录和报错信息，避免手动覆盖。

**卸载**　关闭工具箱，从 Windows「设置 → 应用」卸载，或运行安装目录下的 `Uninstall.exe`。

安装程序仅管理发行包中的文件、卸载程序、开始菜单入口和当前用户的卸载信息。卸载按文件清单删除，仅移除已空的目录。用户配置 `%LOCALAPPDATA%\YSMToolbox`、自行添加到 `web\portraits` 的图片及其他额外文件都会保留。请勿用自有文件覆盖程序自带文件。

如果卸载后重新安装时提示安装目录已有未知内容，请先将提示中的额外文件或文件夹移到安装目录以外，再重试。建议将模型长期放在自己的资料目录。原配置目录无需移动。安装助手若提示备份目录含有其他文件，请先核实并移出自己放入的文件，保留事务记录及其余备份，重新运行同一安装包。

## 从桌面构建目录生成单个 EXE

使用 Windows x64 和 Node.js 22.18 或更高版本。从项目根目录运行。先按[桌面版构建说明](../README.md)生成完整桌面目录，可以为 `desktop\build.mjs` 传入 `--skip-zip`。以下命令要求传入的目录包含 `SHA256SUMS.txt`、主程序和运行时。示例中的目录名应与桌面构建时指定的 `--name` 一致。

```powershell
$package = (Resolve-Path -LiteralPath '.\releases\YSMToolbox-Windows-x64-next').Path
$output = Join-Path (Get-Location).Path 'releases\YSMToolbox-next-Setup.exe'
node .\desktop\installer\build.mjs --package $package --output $output
Get-FileHash -LiteralPath $output -Algorithm SHA256
```

脚本读取主程序的版本和 PE 架构，核验清单中的 SHA-256，调用 Windows 的 Framework64 编译器 `csc.exe` 生成[安装助手](InstallFiles.cs)，再嵌入 NSIS 安装及卸载程序。程序载荷只包含清单中的文件及清单本身。额外的个人立绘会触发构建错误。输出路径须为安装目录之外、尚不存在的绝对 EXE 路径。

### 识别与恢复

1. 先由 NSIS 检查系统架构。助手读取当前用户 HKCU 的 64 位卸载记录，核对原安装路径、产品、卸载命令和宿主的 PE 机型。ARM64 版仍包含 x64 的 Java 和原生服务。版本大小以宿主的四段数字版本为准，清单文件的 SHA-256 区分共用版本号的不同批次。后续发版需要将已核对过的上一版指纹加入 `known-manifests.txt`。
2. 安装助手逐个校验受管文件，拒绝覆盖新增同名文件或通过链接写入。载荷先复制到安装目录旁并校验。更新期间先移动旧文件到备份，再移入新文件，最后更新开始菜单入口与卸载信息。
3. 事务记录在文件替换前写盘。重启后根据阶段判断是否需要恢复旧文件、快捷方式与卸载记录。恢复也会检查备份及新文件的散列，遇到不明变更保留备份并停止。卸载沿用同一流程，只处理清单内的路径和卸载器，不递归清空安装目录。

首次构建下载 [NSIS 3.13 便携 ZIP](https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip)，缓存于 `.build-tools\installer\nsis-3.13.zip`。该版本与 [Scoop Extras 的 NSIS 配方](https://github.com/ScoopInstaller/Extras/blob/master/bucket/nsis.json)交叉核验。构建脚本固定检查 SHA-256 `BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8`。已经缓存后可传入 `--offline`。构建只在本地缓存中展开工具，无需在系统安装 NSIS。使用 NSIS Modern UI 2 和 zlib 压缩，工具许可见便携 ZIP 内的 `COPYING`。

## 隔离验收

```powershell
node .\desktop\installer\check.mjs --package $package --offline
node .\desktop\installer\check-upgrade.mjs --package $package --offline
```

测试版编译时禁用真实注册表、开始菜单与启动应用的操作，在 `.build-tools\installer` 下用模拟记录、独立快捷方式和带标记的隔离目录运行。正式编译会拒绝包含测试开关的助手。

`check.mjs` 检查首装、逐个文件回读及卸载保留。x64 机器上测试 ARM64 包时加 `--expect-incompatible`。

`check-upgrade.mjs` 需要 v0.2.2 x64 便携目录和 `releases` 中上述九批 x64 历史便携目录。脚本用各批原始文件和当前安装器代码生成隔离安装包。模拟 v0.1.9 系列时移除当时尚未写入的两个摘要字段。模拟 v0.2.1 时保留清单和卸载程序的摘要，另行验证摘要异常时拒绝升级、注册失败时恢复旧版。每批升级后逐文件校验，再卸载并检查用户文件内容。

其他检查包括相同版本不同批次、重复安装、降级、免安装目录、目录联接、受管文件变化、独占锁、阶段错误和进程中断后的恢复。脚本保留验收目录以供排查，未运行历史发行的安装程序。真实注册表与开始菜单集成、ARM64 原生运行仍需独立 Windows 用户或虚拟机核验。
