# Windows x64 安装程序

在[发行版](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/tag/v0.1.9)中下载与系统匹配的安装程序 `YSMToolbox-v0.1.9-Windows-x64-Setup.exe` 或 `YSMToolbox-v0.1.9-Windows-arm64-Setup.exe`，运行简体中文安装向导。程序安装在当前用户的 `%LOCALAPPDATA%\Programs\YSMToolbox`，开始菜单会增加「YSM工具箱」。默认不请求管理员权限。运行环境要求见[项目说明](../../README.md)。

关闭应用后，可从 Windows「设置 → 应用」卸载，也可以运行安装目录下的 `Uninstall.exe`。重新安装前请先卸载已有的安装版。若目标路径已有同名文件，安装会停止，避免覆盖已有内容。

安装程序仅管理发行包中的文件、卸载程序、开始菜单入口和当前用户的卸载信息。卸载按文件清单删除，仅移除已空的目录。用户配置 `%LOCALAPPDATA%\YSMToolbox`、自行添加到 `web\portraits` 的图片及其他额外文件都会保留。请勿用自有文件覆盖程序自带文件。

## 从桌面构建目录生成单个 EXE

使用 Windows x64 和 Node.js 22.18 或更高版本。从项目根目录运行。先按[桌面版构建说明](../README.md)生成完整桌面目录，可以为 `desktop\build.mjs` 传入 `--skip-zip`。以下命令要求传入的目录包含 `SHA256SUMS.txt`、主程序和运行时。示例中的目录名应与桌面构建时指定的 `--name` 一致。

```powershell
$package = (Resolve-Path -LiteralPath '.\releases\YSMToolbox-Windows-x64-next').Path
$output = Join-Path (Get-Location).Path 'releases\YSMToolbox-next-Setup.exe'
node .\desktop\installer\build.mjs --package $package --output $output
Get-FileHash -LiteralPath $output -Algorithm SHA256
```

脚本从主程序的 `ProductVersion` 读取版本。它先核验清单中的 SHA-256，再从同一组相对路径生成安装、检查和卸载命令。只有清单内的文件及清单本身会被打入安装程序。清单内出现额外的立绘文件时，构建会停止。输出路径必须是安装目录之外、尚不存在的绝对 EXE 路径。发布时请检查输入目录中的第三方许可、依赖裁剪和产物摘要。

首次构建下载 [NSIS 3.13 便携 ZIP](https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip)，缓存于 `.build-tools\installer\nsis-3.13.zip`。该版本与 [Scoop Extras 的 NSIS 配方](https://github.com/ScoopInstaller/Extras/blob/master/bucket/nsis.json)交叉核验。构建脚本固定检查 SHA-256 `BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8`。已经缓存后可传入 `--offline`。构建只在本地缓存中展开工具，无需在系统安装 NSIS。使用 NSIS Modern UI 2 和 zlib 压缩，工具许可见便携 ZIP 内的 `COPYING`。

## 隔离验收

```powershell
node .\desktop\installer\check.mjs --package $package --offline
```

脚本另行编译测试版，编译时禁用注册表、开始菜单和启动应用的操作，使用 `.build-tools\installer` 下的独立测试目录。测试在安装前放置自定义文件，安装后逐一核对 SHA-256、运行卸载程序，再确认自定义文件仍在。验收目录会保留，便于排查。正式安装版的桌面集成仍应在独立 Windows 用户或虚拟机中手动验证。
