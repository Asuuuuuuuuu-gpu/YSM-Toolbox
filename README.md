# YSM 工具箱 · YSM Toolbox

在 Windows 上打开 **Yes Steve Model（YSM）** 模型，换皮肤、看动画、试物理，再把自己的源模型打包。无需启动 Minecraft，也不用另外安装 Java。

**[下载安装版 EXE](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.1.7-r2/YSMToolbox-v0.1.7-r2-Windows-x64-Setup.exe)**　·　[免安装 ZIP](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.1.7-r2/YSMToolbox-v0.1.7-r2-Windows-x64.zip)　·　[发行说明与校验值](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/tag/v0.1.7-r2)

适用于 Windows 10 / 11 x64，需要 Microsoft Edge WebView2 和支持 WebGL 2 的显卡环境。当前公开版 **v0.1.7-r2**。这是独立的社区工具，模型在本机处理。

**[项目主页](https://asuuuuuuuuu-gpu.github.io/YSM-Toolbox/)　·　[直接打开网页轻量版](https://asuuuuuuuuu-gpu.github.io/YSM-Toolbox/viewer/)**

有 `ysm.json` 源模型目录或 ZIP 时，可直接在浏览器预览，文件留在设备上。打开 `.ysm`、`.mxc`、旧版模型，或使用导出与 Jolt 刚体物理时，请用 Windows 完整版。

**v0.1.8 开发进度**　保存模型后在当前标签按 `F5` 即可刷新。游戏模式按 `F` 依次切换创造飞行、鞘翅飞行和地面，按 `C` 切换匍匐，按 `V` 切换游泳。Android、网页和 Windows 32位兼容版已加入含 `ysm.json` 的 YSM v1、v2 只读预览。以上功能尚未随公开版发布。详见[各平台支持范围](docs/跨平台发布.md)。

![YSM 工具箱首页，包含选择文件夹和选择模型两个入口](docs/images/home.png)

安装程序只为当前 Windows 用户安装，程序目录为 `%LOCALAPPDATA%\Programs\YSMToolbox`。可在 Windows 设置的应用列表中卸载。重新安装前请先退出工具箱并卸载旧版，个人配置会保留。便携版升级时请解压到新目录。

## 第一次使用

1. **安装或解压。** 下载上面的安装版，安装后从开始菜单打开。想放在移动硬盘里就用 ZIP，完整解压后双击 `YSMToolbox.exe`，请保留旁边的目录。GitHub 自动生成的 Source code 是开发用的源码。
2. **打开模型。** 有一个 `.ysm`、`.mxc` 或 `.zip` 文件时，点「选择模型」。有一整个模型库时，点「选择文件夹」，也可以把文件或文件夹拖进窗口。
3. **看看它怎么动。** 在总览里点一张卡片，模型会在单独的标签页打开。初次打开是静态姿势。在「动画点播」选一个动作再按「播放」，或者切到「游戏模式」看待机动画。

## 想做什么？

| 我想… | 在哪里操作 |
| --- | --- |
| 在一堆模型里找到某一个 | 总览支持搜索、排序和翻页。桌面默认每页 5 × 2 个模型，鼠标悬停可查看模型提供的选模动画 |
| 看清模型的背面或某一帧 | 在阅览模式拖动旋转，滚轮缩放，右键平移。暂停后拖动底部时间轴 |
| 边做模型边看改动（v0.1.8） | 在详情页点「刷新模型」，在总览页点「刷新列表」。其他标签保持原样 |
| 看走路、跳跃和飞行效果 | 在游戏模式用 WASD 移动，空格跳跃，Shift 潜行。轻按 R 切换疾跑，F 飞行，V 游泳，G 回到地面 |
| 测试表情、动作或服饰开关 | 展开右上角「动画轮盘」，选择动作或点击齿轮。内容取决于模型自己的配置 |
| 看头发或衣摆的惯性 | 切换到物理模式，按住模型左右晃动后松手。拖动空白处可以转动镜头 |
| 调整脚本输入 | 在参数面板中改变装备、状态效果、环境和变量。没有手动设置的变量保留模型本身的取值逻辑 |
| 同时打包多个源模型 | 在总览中点「批量导出」，勾选需要的模型，检查兼容提示后再保存 |

触屏或窄窗口下，游戏模式提供摇杆和动作按键。模型音效默认关闭，可在「模型资源」中开启。更多操作见[使用手册](GUIDE.md)。

## 导出前先选格式

只有**模型源文件夹或源 ZIP** 可以重新打包。已经打包的 `.ysm` 和 `.mxc` 可打开阅览。请始终保留一份可编辑的源文件。

| 需求 | 建议 |
| --- | --- |
| 保留模型源文件 | 选 YSM v1 或 v2。分享前检查目录，未被引用的文件也可能装入包内 |
| 需要 YSM v3 | 选 v3。该格式无法保留新版 Jolt 物理，清单未指定行为版本时默认按 2.7.0 处理 |
| 保留新版物理并导出编译格式 | 选 MXC，再确认目标游戏版本支持该格式 |

工具箱会先列出已知的不兼容项。你可以切换格式，也可以确认舍弃后再导出。舍弃只作用于导出副本。v3 和 MXC 暂时都不能保留 `anim_time_update`。请在目标游戏版本里复查成品，尤其是自定义脚本、轮盘和物理效果。

## 常见问题

**窗口打不开或一片空白？** 确认 ZIP 已完整解压，并检查 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/) 和显卡驱动。启动日志在 `%LOCALAPPDATA%\YSMToolbox\last-service-error.log`。

**总览没有找到模型？** 检查源目录内是否有 `ysm.json`。部分旧版模型用 `main.json` 和 `arm.json`。压缩包里再套一层 ZIP 时，请先解开外层。

**为什么游戏里和工具箱里有差别？** 模拟器能给动画和脚本提供游戏状态，不能复现所有模组事件和渲染细节。装备会影响查询结果，目前不单独画出装备模型。

**能在浏览器里用吗？** 在程序目录双击 `start-web.bat`，等服务启动后在这台电脑访问 [本地页面](http://127.0.0.1:17841/)。关闭命令窗口即停止服务。手机连接方法见[触控说明](GUIDE.md#游戏模式触控)。

## 文档与项目来源

- [完整使用手册](GUIDE.md) · [深色界面](docs/images/home-dark.png) · [反馈问题](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/issues)
- [技术说明与源码构建](TECHNICAL.md) · [桌面打包与自检](desktop/README.md) · [模型核心](vibeview-core/README.md) · [物理模块](physics/README.md)
- [多平台构建、验收与发布](docs/跨平台发布.md)
- [使用和参考的项目、版本与许可](THIRD_PARTY.md) 包含上游项目、随包依赖、构建工具和测试工具。

工具箱基于 [YesSteveModel](https://github.com/YesSteveModel/YesSteveModel) 和 [YesSteveModel-Native](https://github.com/YesSteveModel/YesSteveModel-Native) 的模型能力，使用 [Three.js](https://github.com/mrdoob/three.js) 渲染、[Jolt Physics](https://github.com/jrouwe/JoltPhysics) 求解物理，并参考 [OpenYSM/YSMParser](https://github.com/OpenYSM/YSMParser) 核对 v3 格式。

## 许可证

Copyright © 2026 YSM Toolbox contributors

YSM 工具箱的原创代码采用 [Apache License 2.0](LICENSE)。第三方代码、运行库和其他依赖各自保留原有许可与声明，详见[第三方项目清单](THIRD_PARTY.md)。

项目许可不授予模型、贴图、音频或立绘的使用权。发行包不附带用户模型或上游内置角色。分享模型前请确认作者授权，反馈问题时请先移除日志中的个人路径。
