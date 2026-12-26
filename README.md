# YSM 工具箱 · YSM-Tools

在电脑或手机上打开 **Yes Steve Model（YSM）** 模型，点播动作、试看特效、调试物理，也能把自己做的模型打包。无需启动 Minecraft，模型文件在本机处理。

**[打开网页版](https://asu.pugua.net/Asu/YSM-Tools/)**　·　[下载 v0.2.2](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/tag/v0.2.2)　·　[使用手册](GUIDE.md)　·　[项目主页](https://asuuuuuuuuu-gpu.github.io/YSM-Toolbox/)

**[v0.2.2 更新简介](docs/v0.2.2.md)**　单独试看特效，按组隐藏模型部件，调整 Jolt 物理参数。[开源仓库](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox) · [备用网页入口](https://asuuuuuuuuu-gpu.github.io/YSM-Toolbox/viewer/)

## 先选一个版本

| 平台 | 入口 | 运行要求 |
| --- | --- | --- |
| 网页 | [直接打开](https://asu.pugua.net/Asu/YSM-Tools/) | 支持 WebGL 2 和 WebAssembly 的新版浏览器 |
| Windows x64 · v0.2.2 | [安装包](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.2.2/YSMToolbox-v0.2.2-Windows-x64-Setup.exe) · [便携 ZIP](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.2.2/YSMToolbox-v0.2.2-Windows-x64.zip) | Windows 10 或 11，需 WebView2 |
| Windows ARM64 · v0.2.2 | [安装包](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.2.2/YSMToolbox-v0.2.2-Windows-arm64-Setup.exe) · [便携 ZIP](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.2.2/YSMToolbox-v0.2.2-Windows-arm64.zip) | Windows 11 ARM64，界面为 ARM64，模型服务依赖系统的 x64 仿真 |
| Android · v0.2.2 | [下载 APK](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.2.2/YSMToolbox-v0.2.2-Android.apk) | Android 9 及以上，需较新的系统 WebView |

各端都能读取 YSM v1、v2、v3 和 MXC，也能从源模型导出这四种格式。Windows 版自带 Java。下载前可查看[各平台说明](docs/跨平台发布.md)和[v0.2.2 发行说明与校验值](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/tag/v0.2.2)。

## 第一次打开模型

1. **打开文件。** 单个模型选「打开模型」或「选择模型」，整个模型库选「选择文件夹」。电脑上还可以直接拖进窗口。支持 `.ysm`、`.mxc`、ZIP、普通未加密 7Z 和模型源目录。
2. **找到模型。** 总览默认每页 10 项，电脑上排成 5 列 2 行。可以搜索、排序、翻页。模型提供了选模动画时，悬停或点击卡片就能看到相应动作。
3. **试一个动作。** 点卡片打开独立标签。初次打开时保持静态，方便检查模型。在「动画点播」选中动作后按「播放」，也可以直接切换到「游戏模式」看待机效果。
4. **看特效。** 打开带特效的模型，在[动画点播 → 特效](GUIDE.md#特效)选中一项，点「单独试看」后拖动时间轴。点「跟随动画」回到原动作和进度。

<details>
<summary>查看首页截图</summary>

![浅色首页的选择文件夹和选择模型入口](docs/images/home.png)
![深色首页](docs/images/home-dark.png)

</details>

## 工作模式

| 模式 | 适合做什么 | 常用操作 |
| --- | --- | --- |
| 阅览 | 检查贴图、骨骼和某一帧的姿势 | 暂停后拖动时间轴，切换皮肤和几何，检查单帧细节 |
| 游戏 | 看走路、跳跃、飞行、表情和换装 | 打开八方向动画轮盘，按模型配置切换动作、开关和滑条。装备、状态效果、环境和变量都能调 |
| 物理 | 看头发、饰品和衣摆的惯性 | 按住模型晃动后松开。模型带有 Jolt 配置时可以显示碰撞体，观察物理骨骼 |
| 姿态 | 定格当前姿势并调整骨骼 | 从基础人体加选头发、裙摆等任意骨骼。在侧栏开 IK 拖动腕踝，可微调膝盖、切换限角和[手动指派](GUIDE.md#姿态模式) |

从左栏进入「设置 → [键鼠操作](GUIDE.md#设置与改键)」，按模式调整快捷键和鼠标，或直接搜索键位。姿态栏顶部可开关 IK 和骨骼名，这两项默认未绑键。点「骨骼树」可直达搜索和单独显示操作。「取消角度锁定」关闭人体限角，单独锁定的关节可用「全部解锁」释放。手工指派与肢体限角按模型和骨架保存在本机，摆姿不会写入模型。

在[动画调试](GUIDE.md#动画调试)里叠加动作、独播某一层，或查看角色为何切换动作。[截图和录制](GUIDE.md#高清截图与动画录制)也适用于总览卡片。在视口按 F7 打开截图，或打开录制面板后按 F9 开始和停止。可以导出透明 PNG、GIF、PNG 序列和设备支持的静音视频。

- **视角**　默认左键旋转，滚轮缩放。右键在阅览和游戏模式平移，在物理模式晃动模型，在姿态模式拖动骨骼。已保存的自定义键位继续生效。点旋转球的 `X`、`Y` 或 `Z` 沿该轴观察，再点同一轴查看背面。双击圆环空白处恢复取景。
- **组显隐**　按组名搜索，点眼睛图标隐藏或显示部件。默认连同全部子组一起切换，取消「连同子组」可只调整当前组。
- **键盘**　`WASD` 移动，空格跳跃，`Shift` 潜行，`Ctrl` 或 `R` 切换疾跑。每按一次 `F`，在创造飞行、鞘翅飞行和地面间切换。`V` 游泳，`C` 匍匐，`G` 直接回到地面。
- **触屏**　左手推摇杆，右手跳跃或下蹲。飞行和游泳时使用上升、下降键。小按钮可切换动作状态。
- **视线和音效**　游戏与物理模式都可以让角色跟随指针转头，游戏模式下的黑色细线（速度线）可单独关闭。模型音效默认关闭，在「模型资源」里开启。
- **反复调试**　在编辑器里保存，回到工具箱按 `F5`。详情页刷新当前模型，总览页刷新列表。没有持续读取权限时会提示重新选择文件。未手动设置的变量由模型自身逻辑决定。

**定位文件和检查明暗**　右键总览卡片选「打开模型所在文件夹」，或点详情侧栏的「所在文件夹」。Windows 会打开资源管理器，压缩包中的模型会定位到最外层的压缩包。网页和安卓使用系统允许的文件入口，详见[文件定位](GUIDE.md#打开模型所在文件夹)。勾选「启用原版光照」可近似查看 Minecraft 实体的面明暗，关闭后方便核对贴图原色。工具箱默认按模型和贴图选择面剔除方式。想对比背面是否可见，可以在「模型资源」试用「强制面剔除」。

## 管理模型库

把模型库的上一级目录拖入窗口。子目录会折叠成文件夹，普通多模型 ZIP 显示为像素压缩包。带 `ysm-pack.png` 的模型包会显示自带封面，`ysm-pack.json` 可指定名称、说明和翻译。

要把几个模型一起分享，在总览中点「制作模型包」，选择模型和封面，填写说明后保存分发 ZIP。想把多个源模型分别编译成单独文件，用「批量导出」。详见[模型包使用说明](GUIDE.md#模型包)。

## 导出前先选格式

从**模型源文件**打开详情页，点「游戏外导出」。已经封装的 `.ysm` 和 `.mxc` 可以阅览，重新打包需要源文件。请保留一份可编辑的原稿。

| 目标 | 建议格式 | 注意事项 |
| --- | --- | --- |
| 保留源文件 | YSM v1 / v2 | 未被清单引用的文件也可能一起打包。请检查目录内容和目标模组的支持情况 |
| 使用 v3 的编译格式 | YSM v3 | 无法保留特效、发光图和 Jolt 物理，导出前需确认舍弃。没有声明来源版本时按 2.6.5 选择兼容级别 |
| 保留特效、发光图和 Jolt 物理 | MXC | 默认按 3.0.0 处理。请确认目标模组支持 MXC |

**旧版 MXC**　新版工具箱仍能读取旧文件。如果旧版工具箱导出的 MXC 含有 Jolt 物理，且目标 YSM 版本采用新的物理存储格式，请用原模型目录或 ZIP 重新导出。不含物理的 MXC 不受影响。

发现目标格式无法保留的内容时，工具箱会列出受影响的文件和字段。可以切换格式，也可以明确确认后从导出副本舍弃这些内容。原稿保持不变。部分动画计时字段和音频格式有限制，见[格式与限制](GUIDE.md#格式与限制)。

[导出提示](GUIDE.md#怎么看导出提示)中，绿色表示当前步骤完成，黄色提醒核对兼容性或未完成项，红色表示失败。「已请求下载」后请在浏览器下载列表中确认文件。

## 常见问题

**在手机上选不到文件夹？** 部分浏览器只能选择文件。把模型源目录压成 ZIP 再打开。旧版源模型请保留同一目录中的 `main.json` 和 `arm.json`，新版请保留 `ysm.json` 以及它引用的资源。

**Windows 版如何安装和升级？** 安装目录为 `%LOCALAPPDATA%\Programs\YSMToolbox`。升级到 v0.2.2 时，退出工具箱并运行相同架构的安装包。向导识别到受支持的旧版本后会显示原版本、目标版本和位置，点击安装即可升级，保留个人配置。遇到文件占用请关闭程序后重试。[安装检查和恢复](desktop/installer/README.md)列出了支持范围。便携版请完整解压到新目录，双击 `YSMToolbox.exe`。

**窗口打不开或一片空白？** 检查浏览器的硬件加速、显卡驱动和 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。Windows 启动日志在 `%LOCALAPPDATA%\YSMToolbox\last-service-error.log`。

**游戏里看起来有差别？** 工具箱会模拟玩家状态、执行动画控制器和 Molang，部分模组事件、光照和渲染细节仍需在游戏中确认。装备设置会改变查询值，目前不会额外绘制装备模型。

## 文档与项目来源

- [完整使用手册](GUIDE.md) · [反馈问题](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/issues)
- [技术说明与源码构建](TECHNICAL.md) · [多平台构建、验收与发布](docs/跨平台发布.md) · [桌面打包与自检](desktop/README.md)
- [跨端模型格式](formats/README.md) · [桌面模型服务](vibeview-core/README.md) · [物理模块](physics/README.md)
- [使用和参考的项目、版本与许可](THIRD_PARTY.md)

工具箱基于 [YesSteveModel](https://github.com/YesSteveModel/YesSteveModel) 和 [YesSteveModel-Native](https://github.com/YesSteveModel/YesSteveModel-Native) 的模型能力，使用 [Three.js](https://github.com/mrdoob/three.js) 渲染、[Jolt Physics](https://github.com/jrouwe/JoltPhysics) 求解物理，并参考 [OpenYSM/YSMParser](https://github.com/OpenYSM/YSMParser) 核对 v3 格式。

## 许可证

Copyright © 2026 YSM Toolbox contributors

YSM 工具箱的原创代码采用 [Apache License 2.0](LICENSE)。第三方代码、运行库和其他依赖各自保留原有许可与声明，详见[第三方项目清单](THIRD_PARTY.md)。

项目许可不授予模型、贴图、音频或立绘的使用权。发行包不附带用户模型或上游内置角色。分享模型前请确认作者授权，反馈问题时请先移除日志中的个人路径。
