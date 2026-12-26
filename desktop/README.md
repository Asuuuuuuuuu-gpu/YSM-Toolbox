# YSM工具箱 · Windows 桌面版

## 使用

Windows 10 / 11 x64 可使用[对应架构的安装程序](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/tag/v0.2.2)，按中文向导安装。安装目录为 `%LOCALAPPDATA%\Programs\YSMToolbox`，配置目录为 `%LOCALAPPDATA%\YSMToolbox`。v0.2.2 安装包支持直接升级已识别的安装版。先关闭程序，再核对向导中的版本和位置。详见[升级与恢复说明](installer/README.md)。

Windows 11 ARM64 可在[发行页](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/tag/v0.2.2)选择文件名含 `Windows-arm64` 的安装包或便携包。窗口和 WebView2 加载器为 ARM64，内置的 x64 模型服务使用系统仿真运行。

在 Windows 10 或 11 x64 上，将[v0.2.2 便携包](https://github.com/Asuuuuuuuuu-gpu/YSM-Toolbox/releases/download/v0.2.2/YSMToolbox-v0.2.2-Windows-x64.zip)完整解压到新目录，打开 `YSMToolbox.exe`。请保留 `runtime`、`native`、`lib`、`web` 目录和随附许可。电脑需要可用的 Microsoft Edge WebView2 运行时和 WebGL 2 图形环境。应用自带 Java 17，正常使用无需安装 JDK、Node.js 或 Minecraft。

如需在浏览器测试，双击同目录的 `start-web.bat`，启动后访问 [本机网页](http://127.0.0.1:17841/)。[触控操作及 Android 连接方式](../GUIDE.md#游戏模式触控)见项目说明。

宿主通过独立的 WebView2 用户目录打开本机界面。每个窗口实例启动一个随包 Java 进程并分配随机端口。窗口关闭后，其作业对象会回收相应的 Java 进程。界面只允许本次服务的主页导航，模型贴图与音效可使用内存中的数据。

- 设置保存在 `%LOCALAPPDATA%\YSMToolbox\settings.json`。窗口位置、大小和最大化状态在退出时保存。前端偏好在收到保存请求时写入。
- 最近目录单独保留最多十个通过系统选择器授权的模型文件夹。导出目录与单次选择的模型文件不会自动获得重新打开权限。
- 损坏的配置会先备份为 `settings-damaged-*.json`。遇到版本高于当前程序的配置时，旧版不会覆盖它。更换程序目录时可以沿用设置。
- 启动出错时可以查看同一目录下的 `last-service-error.log`。缺少 WebView2 运行时的电脑需安装微软提供的 x64 运行时。
- 从本地修复版 v0.1.9-fix 起，窗口收到 WebView2 的无响应或进程退出事件，或界面约 10 秒未响应时，会尝试将最近一次异常写入 `%LOCALAPPDATA%\YSMToolbox\last-ui-error.log`。它只记录本地时间、事件类型、界面、页码和距上次响应的毫秒数。页码为 0 表示没有总览页码。正常使用不写此日志，短暂掉帧也可能没有记录。

YSM-Tools v0.2.2 的[设置与改键](../GUIDE.md#设置与改键)沿用旧配置。可按 F7 打开截图，在[录制面板](../GUIDE.md#高清截图与动画录制)按 F9 开始或停止。窗口位于后台、被最小化或正在处理系统对话框时，宿主暂停心跳超时判断。回到前台后重新计时。浏览器或渲染进程异常退出仍会单独记录。

## 构建

单独构建 Windows x64 可使用下方命令。Windows ARM64 兼容版、Android APK 与网页端请参阅[多平台发布说明](../docs/跨平台发布.md)。

使用 Node.js 22.18 或更高版本。需要 Visual Studio 的 C++ 桌面开发工具、MSVC x64、Windows SDK 与含 C++/WinRT 的头文件，以及 Windows x64 JDK 17。先读取 `JAVA_HOME`，未设置时使用 `C:\Program Files\Zulu\zulu-17`，其他 JDK 目录可以通过 `--java-home` 指定。构建机器还需要工程的 Java 与前端构建环境。 跨端格式和物理模块还需 [Emscripten 及相关工具](../formats/README.md)。

从仓库根目录执行以下命令。把第一行的目录换成解压后含 `YSMToolbox.exe` 的实际路径。只有旧版包时请加 `--base-only`，在安装前端依赖后、构建共享模块前按[物理模块说明](../physics/README.md)重建 Java 物理库与原生 DLL。安装版也可将 `--package` 指向应用安装目录。详细说明见[从源码构建](../TECHNICAL.md)。

```powershell
node .\desktop\restore-dependencies.mjs --package .\releases\YSMToolbox-Windows-x64
npm.cmd --prefix vibeview-web ci
$env:JAVA_HOME = 'C:\Program Files\Zulu\zulu-17'
node .\tools\build-shared.mjs
.\vibeview-core\gradlew.bat -p vibeview-core check installDist
npm.cmd --prefix vibeview-web run build
node .\desktop\build.mjs --name YSMToolbox-Windows-x64-next
```

首次编译宿主会下载指定版本的 Microsoft.Web.WebView2 SDK 并校验 SHA-256。WebView2 加载器和 C++ 运行库静态链接。JDK 通过 `jlink` 生成应用运行时。构建缓存位于 `.build-tools\desktop`。缓存就绪后，`--offline` 会禁止宿主脚本联网下载。

```powershell
node .\desktop\build.mjs --offline --name YSMToolbox-Windows-x64-r2
node .\desktop\build.mjs --offline --stage-only
```

桌面脚本从开发环境的 `vibeview-web/node_modules` 、`physics/licenses` 和 `formats/licenses` 复制前端、物理组件的许可文件。默认产物为 `releases\YSMToolbox-Windows-x64\YSMToolbox.exe`、相邻的 ZIP 和 SHA-256 校验文件。已有同名产物时请指定新的 `--name`。`--stage-only` 仅在构建缓存内生成临时测试包，`--skip-zip` 可以跳过压缩。工程源码、测试模型、浏览器用户目录与开发工具均不包含在发行包中。

### 生成安装程序

运行便携包构建后，用下面的命令把同一套文件打包为每用户安装程序。脚本校验文件清单，用 Windows 的 .NET Framework 编译安装助手，再调用 NSIS。可执行文件的名称可自行更换。

```powershell
node .\desktop\installer\build.mjs --package .\releases\YSMToolbox-Windows-x64-next --output "$PWD\releases\YSMToolbox-next-Setup.exe"
```

## 验收

请将 `--package` 指向要检查的桌面目录。下面的命令使用刚才生成的 x64 包。

```powershell
$pkg = '.\releases\YSMToolbox-Windows-x64-next'
node .\desktop\test.mjs --package $pkg --registration --recovery
node .\desktop\test-model.mjs --package $pkg --model "$env:USERPROFILE\Downloads\homewool_phys.zip" --expect-mxc-physics --check-v3 --compare-readers
```

- `test.mjs` 校验文件清单，在单独的中文测试目录中隐藏运行真实应用。测试进程只保留系统搜索路径，移除 `JAVA_HOME` 与 `NODE_PATH`，验证首页入口与立绘清单、WebGL 2、设置写入与重启恢复、拒绝未选择目录，以及 Java 进程与监听端口的回收。
- `--registration` 通过本机接口注册隔离测试目录，由 WebView2 打开最近的测试目录，在总览进入合成模型、切换视口底色、收放面板、操作姿态右栏的 IK、骨骼名和搜索、切换游戏模式、返回总览，并检查消息响应和重启后的授权记录。另核对录制关闭保护、滚轮方向、截图和录制快捷键、视口和录制帧率的写入与恢复。测试使用脚本新建的独立目录。
- `--recovery` 仅破坏本次测试创建的配置副本，核对自动备份和恢复。
- `test-model.mjs` 使用随包 Java 和原生库。它在内存中把带物理的 ZIP 导出为 YSM v1、v2 和 MXC，再读回几何、动作和 Jolt 配置，逐帧检查求解结果。加入 `--expect-mxc-physics` 可以将 MXC 缺失新物理视为测试失败。`--check-v3` 先检查格式差异，只在 MXC 没有损失、v3 唯一需要舍弃的内容是 Jolt 时确认内存中的测试副本，随后核对 v3 内部版本、行为版本、清单摘要、几何、动画及物理缺省。 `--compare-readers` 还会比较共用读取器与本机服务读出的目标、骨骼、动画时长、循环方式、控制器与音效事件，并按七种场景逐帧验证骨骼姿势和变量。
- 以上测试覆盖本机和隔离环境。全新系统、不同显卡与系统选择器的手动交互仍有单独验证价值。

### 动画指令与音效回归

从工程根目录运行。先安装 `vibeview-web` 的依赖，使用 Node.js 22.18 或更高版本。测试信号和历史文件来自相邻 `YesSteveModel/src/verification/test/resources` 下的 `audio-fixtures` 与 `molang-instruction-fixtures`，发行包不含这些样本。`YSM_TEST_PACKAGE` 指向要验证的解压目录，脚本使用其中的 Java、原生库和静态网页。未设置时使用项目的 `installDist`、`dist` 与开发机的 Java 17。

```powershell
$env:YSM_TEST_PACKAGE = (Resolve-Path -LiteralPath '.\releases\YSMToolbox-Windows-x64-next').Path
node --experimental-strip-types .\vibeview-web\tools\check-instructions.mjs
node --experimental-strip-types .\vibeview-web\tools\check-audio.mjs
```

前一项用工程中的 TypeScript 运行时核对时间轴、控制器进入和退出。后一项验证四种导出容器中的音频名称、媒体内容、同帧事件、控制器音效与选模宽高。下列附加测试需要 Edge 和 `playwright-core`。示例中的 `NODE_PATH` 是本机测试依赖目录，可按实际安装位置调整。

```powershell
$env:NODE_PATH = (Resolve-Path -LiteralPath '.\.build-tools\browser\node_modules').Path
node --experimental-strip-types .\vibeview-web\tools\check-audio-browser.mjs
```

Edge 在隐藏窗口中静音运行，记录真实媒体元素的播放事件、暂停、跳转、控制器入场和切换标签后的释放情况。覆盖源文件夹、ZIP、YSM v1 至 v3 和 MXC。文件夹用内存文件模拟用户选择，检查总览卡片保持静音、详情默认关闭音效。听感、音量和游戏内同步需另行核对。

### 界面与轮盘检查

使用上方环境设置。在项目根目录执行，截图只写入指定输出目录。`home` 检查起始页和两个导入入口，`recent` 模拟 10 条最近记录和 150% 像素缩放，`workspace` 使用带 Jolt 的物理样本，`wheel` 使用包含「日常动作」「鼓掌」「模型配置」的轮盘测试样本。轮盘检查覆盖每块 9 个点、空槽、齿轮和中心按钮。用回车键触发「鼓掌」后，依次点击八条分隔缝，确认当前动作保持不变。

`gallery` 接受含可预览模型和可导出源模型的目录。默认每页 10 个。准备至少 10 个条目可检查 820 × 520 至 1920 × 1080 下的 5 列 × 2 行布局。超过 10 个条目还会验证下一页从 11 开始。测试会在各分页规格下检查选模图层边界，确认前后景覆盖整张卡片、角色止于名字上方，并检查 320 × 640、390 × 760 手机视口的前两行。暂停总览后点击名称区域进入详情，返回时逐个比较可见模型画布的 RGBA 摘要。背景三角形独立运动，整页截图仅用于观察布局。

```powershell
$shots = '.\.build-tools\browser\界面自检'
node --experimental-strip-types .\vibeview-web\tools\check-design.mjs $shots home
node --experimental-strip-types .\vibeview-web\tools\check-design.mjs $shots recent
node --experimental-strip-types .\vibeview-web\tools\check-design.mjs $shots workspace "$env:USERPROFILE\Downloads\homewool_phys.zip"
node --experimental-strip-types .\vibeview-web\tools\check-design.mjs $shots wheel '.\exports\wheel-example-v3.ysm'
node --experimental-strip-types .\vibeview-web\tools\check-design.mjs $shots gallery 'D:\模型库'
node --experimental-strip-types .\vibeview-web\tools\check-touch.mjs $shots "$env:USERPROFILE\Downloads\homewool_phys.zip"
node .\vibeview-web\tools\check-refresh.mjs $shots
node --experimental-strip-types .\vibeview-web\tools\check-movement.mjs $shots '.\exports\wheel-example-v3.ysm' "$env:USERPROFILE\Downloads\homewool_phys.zip"
```

触控检查在 Edge 中模拟支持多指触摸的移动浏览器。用浏览器触摸事件验证摇杆速度、双指跳跃、模式切换、取消触摸、轮盘打断、横竖屏按钮位置和命中范围。

运动检查使用带 0.75 秒跳跃动作的样本，以固定时间步长验证播放进度和画面中的位移。测试页单独保留 WebGL 绘制缓冲区以测量跳跃、飞行、匍匐和起身时的角色轮廓。

刷新检查使用临时目录、本机服务和浏览器临时存储，覆盖模型保存、损坏重试、取景、列表增删、合集成员变化、一次性文件重选和标签隔离。

使用 `all` 时依次传入物理测试 ZIP、含可导出源模型的模型库目录和可选的轮盘测试模型。额外检查总览、批量选择、物理模式配色，以及从总览到详情和从视口到首页往返时漂浮三角形的连续性。首页交互单独使用 [check-start.mjs](../vibeview-web/tools/check-start.mjs) 验证。脚本在指定目录创建不含用户立绘的临时站点副本，使用 1 像素 PNG 测试文件和损坏文件检查发现、排序、跳过、刷新与轮播。检查四种窗口下的居中布局、右下角版本号、明暗主题、双行按钮、前后两层斜切角与背板偏移。逐页检查导航栏高度及控件位置，验证方向键能在首页和工作标签之间切换。按 Ctrl+O 和 Ctrl+Shift+O 验证两种文件选择器。切到总览或弹出立绘说明后，确认首页不再接管快捷键。

```powershell
node --experimental-strip-types .\vibeview-web\tools\check-start.mjs $shots
```

桌面包读取 `web/portraits`，开发时可放入 `vibeview-web/public/portraits`。该目录的文件会随 Vite 构建进入发行版，发布前应核对素材。用户在已解压的便携包内新增图片不需要重新构建。

### 交互检查

在项目根目录执行。将 `$sampleDir` 设为本地测试样本目录，并将示例文件名替换为实际文件名。样本 ZIP 应包含玩家、待机动作和有效的 Jolt 物理定义。测试随包页面时，设置 `YSM_TEST_PACKAGE` 并将包内 `web` 目录作为末尾参数传入。测试输出只保留在本机构建缓存。

```powershell
$sample = Join-Path $sampleDir 'sample-265.zip'
node vibeview-web/tools/check-settings.mjs $sample
node vibeview-web/tools/check-animation-debug.mjs $sample
node vibeview-web/tools/check-pose.mjs $sample
node vibeview-web/tools/check-pose-controls.mjs $sample
node vibeview-web/tools/check-capture.mjs $sample
node vibeview-web/tools/check-recording.mjs
node vibeview-web/tools/check-card-recording.mjs
```

截图检查覆盖四种模式、选模卡片、取景、预览和保存重试。录制检查用合成模型核对 0.75 秒的 45 帧、循环、提前停止、回放、实时操作和视频能力降级。旧选模 GIF 脚本可通过 `TEST_WEB_ROOT` 指定页面目录。

### 姿态与骨架识别

运行 `node vibeview-web/tools/check-pose-layout.mjs $source176`，其中 `$source176` 是 176 骨样本的源 ZIP 路径，可再传入独立构建的网页目录。脚本在 1280×800、3840×2088（150% 缩放）和三种触屏尺寸检查侧栏、键鼠设置、骨骼加选、膝盖微调与手动锁。桌面另检查未提交数字或搜索后直接拖动、撤销重做、超限角度显示和单轴校正。截图写入 `.build-tools/browser/pose-layout-*`。

需要两份实模时，设 `$source265` 为 265 骨源 ZIP 的路径、`$web` 为已构建的页面目录。运行 `node vibeview-web/tools/check-pose-layout.mjs $source176 $web $source265` 检验短窗口内的列表滚动，再运行 `node vibeview-web/tools/check-pose-bounds.mjs $source176 $source265 $web`。后者检查 1360×880 等断点下所选骨骼与相邻行、两个单独显示按钮的上下边缘和中心，并在窄屏切换 IK 和名称、开合端点菜单后重新测量手腕位置。

在上方的 Edge 环境中，用 `check-pose.mjs` 验证冻结帧、单关节旋转、IK、鼠标与触控、撤销、分组显隐和截图。省略参数时只运行合成模型检查。完整检查使用 265 骨样本 的手脚、动画和物理配置，另用 `check-pose-controls.mjs` 检查高级设置、手工指派、模型间隔离和窄屏布局。两个脚本都可将已构建的网页目录作为第二个参数传入，截图在 `.build-tools/browser/` 的独立子目录中。

若本地有 176 骨样本，将 `$source176` 设为该 ZIP 的实际路径，再运行 `node vibeview-web/tools/check-pose-extra.mjs $source176`。也可将已构建的网页目录作为第二个参数。脚本在 1440×920、3840×2080 和 390×844 三种尺寸检查基础人体加选同枢轴侧发、切换预设、标签避让、逐根拖动和撤销，在桌面额外检查小腿侧摆、Alt 拖动转向、自由模式、旋转与缩放。

以下检查只需要 Node.js 与前端依赖。实模诊断可传多个源 ZIP、含 `models/` 的目录或单份几何 JSON。脚本在内存中去重，逐份列出映射和三档骨骼数，再将骨名与父级统一换成编号重测。汇总按文件名 `main.json` 区分主模型与其他几何。核对人体时应检查头部及双侧肩肘腕、髋膝踝，确认载具和不完整骨架回退至完整模式。

```powershell
node --test vibeview-web/test/pose-rig.test.mjs vibeview-web/test/pose-editor.test.mjs vibeview-web/test/pose-joints.test.mjs vibeview-web/test/pose-visibility.test.mjs
node vibeview-web/tools/check-rig.mjs $sample '..\YesSteveModel\src\main\resources\assets\ysm\builtin'
```

### 导出格式检查

在上方 `YSM_TEST_PACKAGE` 和 `NODE_PATH` 环境设置下运行。可省略 ZIP 路径，仅使用合成模型。

```powershell
node --experimental-strip-types .\vibeview-web\tools\check-export-compatibility.mjs "$env:USERPROFILE\Downloads\homewool_phys.zip"
```

脚本用临时目录模拟桌面选择器，实际调用本机注册、检查、导出和保存接口。覆盖普通下载与桌面保存、回车防误触、切换格式、改动源文件、重复文件名、批量取消和混合批次。长列表样例舍弃 72 个计时字段及一个 WAV 后会检查全部 72 个动作是否可回读。测试文件位于 `.build-tools\desktop\格式选择-*`。设置 `YSM_TEST_SHOTS=1` 可附带测试截图。

用 `node vibeview-web/tools/check-feedback.mjs $source176 $web` 检查姿态与导出短提示。覆盖恢复定格、重新开启限角、切换标签、关闭弹窗、失败重试和下载请求。成功提示为 1500 ms，警告和失败提示为 5200 ms。检查进度条左边缘固定，关窗后沿用原计时，窄屏不遮挡按钮。浏览器仅确认下载请求，真实写入另看服务或 Android 保存回执。

## 宿主消息

页面通过 `window.chrome.webview.postMessage({id,type,data})` 发送对象。回复使用相同的字符串 `id`，成功返回 `{id,ok:true,data}`，失败返回 `{id,ok:false,error}`。选择取消时成功返回 `null`。

| 操作 | 输入和结果 |
| --- | --- |
| `settings.get` | 返回界面配置对象 |
| `settings.set` | 保存完整的 `data` 对象并返回保存结果 |
| `choose.folder` | 单选模型目录 |
| `choose.model` | 可多选 ZIP、7Z、YSM 与 MXC 文件 |
| `choose.output` | 单选导出目录 |
| `drop.item` | 只接受 WebView2 附带的本机文件对象，忽略页面提交的路径文本 |
| `reveal.model` | 由 `data.grant` 与 `data.path` 指定授权和相对位置，核对后打开目录或选中文件 |
| `reopen.folder` | `data.path` 必须精确匹配宿主保存的最近模型目录 |

选择成功时，宿主在工作线程中向本次 Java 服务发送所选路径。服务收到的 JSON 为 `{type,paths}`，返回 `[{id,type,name,path}]`。注册请求的 `X-YSM-Session` 来自宿主为 Java 子进程单独设置的 `YSM_TOOLBOX_SESSION`，页面仅获得注册结果。
