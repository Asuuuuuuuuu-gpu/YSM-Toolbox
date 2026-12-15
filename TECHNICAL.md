# YSM 工具箱技术说明

本文说明 **v0.1.8 开发版**。Windows x64 的构建示例从已发布的 v0.1.7-r2 恢复相同的运行库。面向需要编译、调试或扩展工具箱的开发者。使用方法见 [README](README.md)，上游项目和许可见 [第三方项目清单](THIRD_PARTY.md)。

## 各端如何共用核心

网页、Windows 三种架构和 Android 共用 `vibeview-web/src`。`raw.ts` 先判断来源与格式，`unpack.ts` 处理 ZIP 或 YSM v1/v2，`modelService.ts` 仅在需要旧版源目录、YSM v3、MXC 或宿主缺少解包能力时连接桌面服务。读取路径在解码前确定。格式、路径或摘要校验失败会终止当前操作。

`legacyArchive.ts` 在内存中按格式核验 MD5，再通过 Web Crypto 与流式解压校验各成员。MD5 仅用于发现损坏。文件名编码上限 8192 字节，包体和展开各限 256 MiB，最多 10000 个成员。大于等于 1 MiB 的归档优先使用专用 Worker，取消时终止任务。目录、ZIP 内部和单文件打开共用同一条路径。封装模型返回前移除 `source`，即使可以还原成员，也只能预览。

## 1. 从输入到画面

```text
Windows 宿主 ── WebView2 消息 ──┐
                               ├── React 工作区 ── 目录索引 / ZIP 拆分
浏览器或 Android 文件选择器 ──┘                │
                          ┌─────────────────────┴──────────────────┐
                源目录、ZIP、YSM v1/v2            旧目录、v3、MXC 由本机 Java 解析
                          └─────────────────────┬──────────────────┘
                                          Bundle / Target
                                                │
                            控制器 → Molang → 轨道采样 → 骨骼姿势
                                                │
                                      可选 Jolt 物理增量
                                                ↓
                                      Three.js / WebGL 2
```

图中表示主要数据依赖。Molang 在条件选择、时间轴与关键帧采样等多处执行。**导出从原始源文件集合开始**，不使用当前屏幕上的网格或动画姿势。

| 层 | 入口 | 职责 |
| --- | --- | --- |
| Windows 宿主 | [Main.cpp](desktop/Main.cpp)、[Service.hpp](desktop/Service.hpp)、[Bridge.hpp](desktop/Bridge.hpp) | 创建窗口、启动子进程、选择文件、管理本机设置 |
| 工作区 | [main.tsx](vibeview-web/src/main.tsx)、[LibraryPanel.tsx](vibeview-web/src/LibraryPanel.tsx)、[Viewer.tsx](vibeview-web/src/Viewer.tsx) | 管理标签、索引、预览生命周期、控制面板和输入 |
| 浏览器运行时 | [runtime.ts](vibeview-web/src/runtime.ts)、[scheduler.ts](vibeview-web/src/scheduler.ts)、[scene.ts](vibeview-web/src/scene.ts) | 推进状态、调度控制器、混合姿势、管理渲染资源 |
| 本机服务 | [PreviewServer.java](vibeview-core/src/main/java/vibeview/core/PreviewServer.java)、[DesktopFiles.java](vibeview-core/src/main/java/vibeview/core/DesktopFiles.java) | 提供静态页面、文件访问、容器读取、编译、导出和物理会话 |
| 格式适配 | [模型解析与写入](vibeview-core/src/main/java/com/elfmcys/ysm/format/parser/)、[历史格式读取](vibeview-core/src/main/java/com/elfmcys/ysm/natives/legacy/) | 复用 YSM 类库和 `ysm.dll`，补充历史格式和物理定义处理 |
| 物理桥接 | [jolt.ts](vibeview-web/src/jolt.ts)、[physicsWorker.ts](vibeview-web/src/physicsWorker.ts)、[session.h](physics/session.h) | 同一物理配置编译器和 Jolt 世界。浏览器线程运行 WebAssembly，桌面另保留本机接口作兼容与对照 |

下文中的 TypeScript 文件均位于 `vibeview-web/src`。Java 主服务的包路径为 `vibeview-core/src/main/java/vibeview/core`。

## 2. 构建与运行

### 2.1 准备开发环境

使用 Windows x64、x64 JDK 17、Node.js 22.18 或更高版本和 npm。设置 `JAVA_HOME` 指向 JDK 根目录。Java 构建使用仓库的 Gradle Wrapper，前端使用 `package-lock.json` 固定依赖。首次构建需要下载依赖。

**恢复运行库**时请先下载并解压 v0.1.7-r2 Windows 便携包，找到直接包含 `YSMToolbox.exe` 的文件夹。以下命令从源码仓库根目录执行，假设该文件夹名为 `YSMToolbox-v0.1.7-r2-Windows-x64`，位于仓库的同级目录。根据实际解压位置调整第一行。

```powershell
$package = (Resolve-Path -LiteralPath '..\YSMToolbox-v0.1.7-r2-Windows-x64').Path
node .\desktop\restore-dependencies.mjs --package $package
```

[恢复脚本](desktop/restore-dependencies.mjs)核对四份文件的 SHA-256，遇到不同版本的已有文件会中止，可在干净的源码目录中恢复。处理其他版本时应同时核对 Java 类接口、原生 ABI 与物理协议。发行包使用精简后的 YSM 类库，保留运行所需的类和许可，省去内置模型、游戏资源和重复的原生文件。处理规则见 [runtime.mjs](desktop/runtime.mjs)。

| 发行包内位置 | 源码树中的位置 | 用途 |
| --- | --- | --- |
| `lib/ysm-3.0-snap2.jar` | `vibeview-core/libs/ysm-3.0-snap2.jar` | 格式定义、模型编译器、原生接口 |
| `lib/ysm-jolt-physics.jar` | `vibeview-core/libs/ysm-jolt-physics.jar` | 物理清单解析、校验与规格编译 |
| `native/ysm.dll` | `vibeview-core/native/ysm.dll` | 容器和媒体处理 |
| `native/toolbox-physics.dll` | `vibeview-core/native/toolbox-physics.dll` | Jolt 求解器及 JNI 桥接 |

### 2.2 编译并启动本机网页

```powershell
.\vibeview-core\gradlew.bat -p vibeview-core check installDist
npm.cmd --prefix vibeview-web ci
npm.cmd --prefix vibeview-web test
npm.cmd --prefix vibeview-web run build
.\start-ysm-toolbox.bat
```

每条命令成功后再运行下一条。浏览器访问 [本机页面](http://127.0.0.1:17841/)，用 Ctrl+C 停止服务。启动脚本仅在缺少构建结果时尝试构建，修改代码后需重新运行对应的构建命令。单独启动 Vite 可以开发页面，完整的容器、导出和 Jolt 功能需要 Java 服务。直接双击 `dist/index.html` 缺少这些接口。

只验证一个容器时，可显式指定文件，避免 Gradle 的 `run` 任务使用外部上游仓库中的默认样例。

```powershell
$sample = (Resolve-Path -LiteralPath '.\sample.ysm').Path
.\vibeview-core\gradlew.bat -p vibeview-core run "-Psample=$sample"
```

### 2.3 构建 Windows 程序

还需 Visual Studio 的 x64 C++ 桌面开发工具、Windows SDK 和本机 WebView2 运行时。先完成上节编译并停止开发服务。使用未占用的输出名称。

```powershell
$name = 'YSMToolbox-v0.1.8-Windows-x64-local'
node .\desktop\build.mjs --java-home $env:JAVA_HOME --name $name
$built = (Resolve-Path -LiteralPath ".\releases\$name").Path
node .\desktop\test.mjs --package $built --registration --recovery
```

[打包脚本](desktop/build.mjs)使用已生成的 `vibeview-core/build/install/vibeview-core/lib` 与 `vibeview-web/dist`，通过 MSVC 编译 C++20 宿主，链接 WebView2 Loader，再用 `jlink` 生成裁剪的 Java 17 运行时。首次运行会下载并校验指定版本的 WebView2 SDK。已有缓存时可追加 `--offline`。同名目录或 ZIP 已存在时脚本会停止。产物包括可运行目录、目录内的 `SHA256SUMS.txt`、ZIP 及其 `.sha256` 文件。

需要安装程序时，可在便携版自检通过后单独生成安装 EXE。[安装包脚本](desktop/installer/build.mjs)按便携包校验清单验证输入，首次运行通过 `curl.exe` 获取并核验 NSIS 3.13。输出需使用包目录以外、尚不存在的绝对路径。

```powershell
$installer = Join-Path (Resolve-Path -LiteralPath '.\releases').Path "$name-setup.exe"
node .\desktop\installer\build.mjs --package $built --output $installer
```

桌面打包脚本只复制网页入口、构建后的 `assets` 和立绘目录内的使用说明，发布前仍应检查最终文件清单。首页、Windows 程序和 Android 的版本号统一读取 `vibeview-web/package.json`，更新时同步 npm 锁文件。

### 2.4 构建各端共用的 Jolt 物理模块

`node physics/prepare.mjs` 读取同级的 `YesSteveModel` 和 `YesSteveModel-Native` Git 仓库，要求本地含脚本指定的提交。另需 Git、tar、curl、CMake 3.24 及以上、Ninja 和支持 C++23 的 MSVC。准备脚本会拉取 JoltPhysics、yalantinglibs 等依赖并应用补丁，生成 Java 消息类型、解析器和物理 JAR。原生脚本将 JNI 桥接和求解器构建为独立 DLL。升级前检查两份脚本中的版本与补丁，关闭占用 DLL 的进程。

需要发布全部目标时，按[物理模块构建说明](physics/README.md)启用 Emscripten 4.0.19，依次运行 `node physics/prepare.mjs` 和 `node physics/build-browser.mjs`，再构建前端。普通源码调试可跳过此步骤，届时仅 Windows 完整版使用本机物理服务。`desktop/build-matrix.mjs` 会验证四种前端构建均包含物理 Worker 且 SHA-256 相同。

```powershell
node .\physics\prepare.mjs
.\physics\build-native.cmd
.\vibeview-core\gradlew.bat -p vibeview-core check installDist
```

这条路径仍需要基础 YSM 类库和容器 DLL。原生编译日志位于 `native-cache/jolt.log`。

## 3. 本机服务与文件访问

桌面版每个窗口创建一个 Java 子进程，使用 `127.0.0.1` 上的随机端口。宿主读取标准输出中的服务地址，再加载对应页面。Windows 作业对象负责在宿主关闭时终止子进程。便携包的 `start-web.bat` 单独启动同一套 Java 服务，默认端口为 17841。移动布局适用于窄窗口与触摸输入，回环地址只指向正在运行服务的那台设备。

- 桌面桥由 `desktop.ts` 和 `Bridge.hpp` 对接。系统选择器返回的路径由宿主注册，网页用选择凭据扫描目录、按需读取或保存。扫描先传元数据，`DiskFile` 在需要内容时请求字节，同时检查文件大小与修改时间。单模型刷新可向 `/api/desktop/scan` 传入授权根内的相对路径 `X-YSM-Path`，只列出该子树或容器，沿用文件读取的路径校验。
- 浏览器直接使用文件选择器和用户拖入的文件，导出交给浏览器下载。偏好设置写入当前站点的 `localStorage`。桌面偏好位于 `%LOCALAPPDATA%\YSMToolbox\settings.json`。预设按模型路径与渲染目标区分，最多 80 组，每组最多 300 个数值。
- 静态资源使用 GET。下表中的计算请求使用 POST，`Content-Type` 为 `application/octet-stream`，包括承载 JSON 的物理打开请求。服务检查请求携带的 Origin。桌面文件访问使用独立的 `/api/desktop/` 路径和凭据检查。

| 路径 | 请求 | 响应 |
| --- | --- | --- |
| `/api/normalize` | YSM 或 MXC 原始字节 | 预览 JSON，`X-YSM-Format` 标识识别结果 |
| `/api/normalize/source` | 旧版源目录打成的请求 ZIP | 编译后的预览 JSON |
| `/api/audio`、`/api/audio/source` | 容器或请求 ZIP | 音效别名索引和分段数据 |
| `/api/export/check` | 请求 ZIP | MXC 与 v3 的兼容性报告 |
| `/api/export/mxc`、`/api/export/ysm-v1`、`/api/export/ysm-v2`、`/api/export/ysm-v3` | 请求 ZIP，必要时附损失确认值 | 成品字节或桌面保存结果 |
| `/api/physics/open`、`/api/physics/step/{id}`、`/api/physics/close/{id}` | 创建、步进、关闭 | 会话信息、二进制帧、HTTP 204 |

服务使用六个工作线程。模型文件操作由 `ModelWorkspace` 为每次请求建立临时目录，完成后清理。请求 ZIP 中的源文件统一置于 `model/`，可选生成图为根目录下的 `preview.png`。服务检查路径、重名项、展开长度和 CRC。请求体与解包后的模型文件各限 256 MiB，源文件最多 10,000 个，预览图单独限 16 MiB。

## 4. 模型索引、加载和数据结构

[目录索引](vibeview-web/src/library.ts)先定位 `ysm.json`，再查找同时具有 `main.json` 和 `arm.json` 的旧版目录。清单内部的同名几何目录默认归父模型，带独立 `info.json` 的旧版子模型例外。普通文件归最近的模型根，子模型及独立容器另建条目。ZIP 在需要预览时才解开，单条目直接打开，多条目进入子总览，内层 ZIP 不递归展开。

同一条目的并发加载共享 Promise，总览最多同时解码两份归档。最近使用缓存最多 10 个条目，按展开内容估计的上限为 64 MiB。刷新会取消旧任务，切走页面会释放预览绘制对象。此上限不覆盖已打开的标签、解码中间值、贴图或 GPU 显存。

[刷新逻辑](vibeview-web/src/sources.ts)为每个标签保留来源和包内路径。桌面授权由最后一个关联标签释放，浏览器文件句柄仅在当前会话使用。普通文件选择框返回快照时需要重选。刷新列表按路径、大小和修改时间统计增删变化，重新读取可见卡片以覆盖同大小、同修改时间的更改。刷新模型先解析新内容，成功后替换当前标签的数据，失败时保留旧模型。关闭标签会取消未完成的扫描并丢弃迟到的结果。

| 输入 | 读取路径 | 能否作为导出源 |
| --- | --- | --- |
| 现代目录或 ZIP 中的源模型 | [raw.ts](vibeview-web/src/raw.ts) 读取 `files.player`、可选载具和投射物、几何、皮肤、动作、控制器、轮盘及函数 | 可以 |
| 旧版源模型 | `/api/normalize/source` 调用上游解析器推断清单，前端保留原文件集合 | 可以 |
| YSM v1、v2 | 共享解包器读取资源和 `physics.json`。缺少现代清单的旧包由桌面服务接管 | 仅阅览 |
| YSM v3 | `LegacyInspection` 在原生缓冲区有效期内生成预览数据，音频走单独的导入路径 | 仅阅览 |
| MXC | `ModelFileView` 读取清单、公共资源和各目标，`PhysicsSource` 解析 `ModelData` 顶层第 4 号字段 | 仅阅览 |

Java 的 `ModelFormat.detect` 先匹配 MXC 文件头，再交给 `LegacyContainerHeader` 识别三代 YSM。文件扩展名只用于前端选择入口。

[预览类型](vibeview-web/src/types.ts)中的 `Bundle.version = 1` 是预览数据结构版本。它与容器版本及脚本行为版本相互独立。每个 `Target` 持有骨骼、皮肤、按“组名/动作名”索引的动作、控制器和可选物理配置。只有源模型保留 `Bundle.source`，其中的原始文件用于导出。临时替代皮肤仅用于显示，修复导出问题应修改源清单或补齐实际资源。

## 5. 渲染与模型总览

### 骨骼和贴图

1. 源几何从 `minecraft:geometry[0]` 读取。点坐标变换为 `(-x, y, z) / 16`，旋转分量变换为 `(-rx, -ry, rz)` 后转弧度，欧拉顺序为 ZYX。父子节点的位置取绝对枢轴之差，动画平移在绑定姿势上叠加。
2. [faces.ts](vibeview-web/src/faces.ts)按当前皮肤的 UV 区域缓存透明度分类。全透明面跳过，完整且不透明的外壳进行单面剔除。同一骨骼内仅当两个不透明闭合外壳的面顶点完全对应、绕序相反时，才移除共面内侧。开放几何和混合透明面保守处理。`all_cutout` 可要求对闭合外向几何额外剔除背面。
3. 对负尺寸可能形成的内向壳，保留原始绕序并延后绘制，使用严格深度比较和多边形偏移。贴图使用最近邻采样，着色器把采样坐标限制在对应 UV 矩形的半像素内边界，减少相邻纹理渗色。渲染器请求抗锯齿和反向深度缓冲，实际能力取决于 WebGL 实现。
4. `Viewport.fit` 把可见网格包围盒的角点投影到相机坐标系，结合可用画面和视场计算距离。参考网格取模型最低点下方，跳跃和拖动物理时保持地面稳定。近远裁剪面随模型范围更新。切换工作标签保留相机参数，释放原视口与 WebGL 上下文。

### 选模动画

[CatalogPreview](vibeview-web/src/catalog.ts)为每张卡片保留独立的时钟、变量和控制器状态。基础动作读取 `properties.preview_animation`，依次匹配原名、`main/`、`extra/` 和其他同名动作，失败时尝试 `idle`。悬停、移出、选中分别使用 `hover`、`hover_fadeout` 和 `focus`。总览静音。

卡片遵循 YSM 的 52 × 90 布局。`gui_background` 和 `gui_foreground` 覆盖整张卡片，角色画布位于两层之间，只占顶部 52 × 70。名称在最上层，居中叠在底部 20 个单位内，换行宽度为 45 个单位。窗口缩放时各层共享同一比例。`catalog.displayName` 从语言文件的 `metadata.name` 读取，优先使用 `zh_cn`，缺少该文件时尝试 `en_us`。没有译名时沿用清单名称。颜色和字形格式仅在显示时解析。

角色使用固定正交相机，保留作者设计的进场偏移。宽高缩放分别计算，清单缺省或值为 0.7 时继承玩家主几何的对应值。可见卡片共用一个 WebGL 渲染器，绘制后把画面复制到各自的 2D 画布，避免为每个模型单独申请 WebGL 上下文。

## 6. 动画调度和 Molang

`Viewer.tsx` 通过 `runtime.ts` 的 reducer 接收播放、拖动、输入、模式切换和逐帧事件。打开详情默认显示静态姿势。手动点播只处理所选动作，游戏模拟和总览共用控制器调度器。页面进入后台时 `clock.ts` 暂停帧驱动，恢复后从新的计时起点继续。

### 一次模拟更新

1. `travel.ts`、`gameplay.ts` 和 `world.ts` 建立移动、装备、状态效果与环境查询。手动覆盖值优先。新建玩家模拟时执行一次 `@player_init`，随后执行 `@player_update`，其第一个参数指示该步是否推进。
2. [controller.ts](vibeview-web/src/controller.ts)按目标发现控制器。玩家主要顺序为前置并行层、主动作、持物及交互叠加层、额外动作与界面层、后置并行层、护甲层。后面的控制器能读到本步前面控制器写入的变量。载具和投射物有独立的控制器顺序。
3. 先用上一采样状态计算 `query.any_animation_finished` 与 `query.all_animations_finished`，再按声明顺序选择首个命中的过渡条件。切换时先退出子状态，再运行旧状态的 `on_exit` 与新状态的 `on_entry`。同一次求值记录已访问状态，避免空状态反复跳转，`ysm-entry-` 子控制器最多进入五层。
4. `scheduler.ts` 为每条轨道记录进入时刻、混合时长、循环方式和请求标识。普通入场混合延后轨道时间轴，内置起跳允许动作与混合同时开始。落地后若短动作仅余最多 0.2 秒，可继续采样收势，地面查询已经恢复。自定义主控制器按自身规则处理。
5. [layers.ts](vibeview-web/src/layers.ts)二分查找关键帧，使用前一帧的 `post` 和后一帧的 `pre`，支持线性与 Catmull–Rom 插值。[pose.ts](vibeview-web/src/pose.ts)逐骨骼、逐轴混合，跟踪已写入的通道和过渡起点。支持固定时长和分段 `blend_transition` 曲线。循环边界先采样末帧，越过边界再进入下一轮。
6. `timeline.ts` 根据已跨过的时间区间触发脚本和声音。拖动进度时从运行时检查点重算，跳过补播音效。详情音效默认关闭，开启后由 `SoundPanel.tsx`、`audio.ts` 按需载入，音效入口统一为 `SoundBank`。源模型和现代 v1/v2 直接读本地文件，桌面服务解析的模型由 `PreviewAudio` 按需读取媒体。

### 脚本求值

- [molangParser.ts](vibeview-web/src/molangParser.ts)将受支持的表达式解析为语法树，[expression.ts](vibeview-web/src/expression.ts)解释执行。分支只计算被选中的一侧，支持块、循环、`for_each`、`return`、`break` 和 `continue`。每次顶层执行有 65,536 次节点求值预算，计数型循环最多 1,024 次。
- `properties.origin_ver` 决定指令语义。声明低于 3.0 时，数组中各条指令有独立局部变量和返回边界。3.x 将同组指令作为一个程序，并保留语句分隔。开启 `merge_multiline_expr` 时源文件解析先按换行合并。源模型缺省使用 3.x 语义，v3 导出缺省写入 2.7.0。跨格式排查时首先核对这个差异。
- 函数目录默认为 `functions/`，也可通过 `files.function_path` 设置。文件 `sum.molang` 可用 `fn.sum(...)` 调用。调用帧独立保存 `args` 和 `t.*`，同一实例共享 `v.*` 与 `roaming.*`。同名控制器处理函数取首个匹配项。脚本可通过 `ctrl.set_animation`、`ctrl.set_beginning_transition_length` 和返回状态控制当前轨道。
- 手动覆盖与脚本写值分开保存。未定义的 `v.size` 直接作为缩放时，该轴沿用输入姿势，初始值为 1。表达式 `v.size ?? 2` 显式指定缺省值，手动覆盖的 0 仍为有效数值。取消覆盖后使用脚本最近写入的值。
- `perlin.ts` 提供 Perlin 噪声，`dynamics.ts` 管理一阶与二阶响应。它们独立于 Jolt。Java 的 `PreviewExpression` 优先使用表达式源码，缺少源码时尝试从已编码程序恢复。无法还原的字节码保留格式和载荷，由 `diagnostics.ts` 标记，前端不直接执行这类载荷。
- `wheel.ts`、`WheelPanel.tsx` 和 `wheelLayout.ts` 处理 `extra_animation`、分类和按钮表单。动作通过 `player.cap` 进入叠加层。表单读写使用同一 Molang 环境，八边形分区的空位与分隔缝不触发动作。

## 7. 两种移动输入与物理求解

**游戏模式。** `MovementPad.tsx` 和 `useJoystick.ts` 统一键盘、摇杆与触控动作。斜向输入归一化，摇杆幅度参与速度计算。`travel.ts` 根据朝向积分世界坐标，跳跃按每秒 20 个游戏刻计算并在刻间插值。视口另算一个有界的弹簧偏移，步行、疾跑、飞行有不同的移动幅度。松手回位只影响显示，不反向写入查询、累计里程或 Jolt 根位置。

键盘 `F`、视口按钮和触控按钮按当前状态切换创造飞行、鞘翅飞行、地面。创造飞行 `fly` 的悬停目标为视口内玩家参考高度的 9%。鞘翅飞行 `elytra_fly` 设置 `query.is_gliding`，默认以水平 12 格/秒、垂直 −2 格/秒滑翔。临时鞘翅只在胸甲栏未设置时提供给装备查询和动作控制器。匍匐与游泳分别驱动 `climbing` / `climb` 和 `swim_stand` / `swim`，匍匐保留接地状态。趴姿低于地网时由渲染层校正，重新取景时保留起身所需的空间。

**物理模式。** 指针射线命中模型包围盒后，视口暂停轨道相机操作，将屏幕位移投影到通过模型中心、朝向相机的平面。`physics.ts` 求解阻尼弹簧，松手时保留速度并逐步回中。模型局部平移经身体偏航变换到世界坐标，提供位置、位置差、地速与垂直速度。拖动不会改变角色朝向。拖动包围盒以外的空白处仍可转动相机。

### Jolt 帧协议

只有游戏或物理模式的 `player/main` 启动 Jolt。前端提交绑定骨骼和源 JSON 或已编译定义。`PhysicsCompiler` 根据绑定姿势按前序构建骨骼映射。后续帧使用物理世界返回的顺序。每个会话最多保留一个进行中的步进请求，等待期间更新最新姿势，避免排队回放过时输入。

Vite 只在用户进入相应模式时加载独立 Worker。TeaVM 编译的 `PhysicsCompiler` 校验骨骼与配置，Emscripten 构建的 Jolt 负责逐帧求解。单个会话拥有自己的 WebAssembly 内存。切换模式、关闭标签或取消加载都会终止对应线程。桌面 JNI 和 WebAssembly 共用 C++ 步进与碰撞体快照逻辑，轨迹差异见[物理验证](physics/VALIDATION.md)。

| 数据 | 小端 Float32 个数 | 含义 |
| --- | --- | --- |
| 输入帧头 | 5 | 秒为单位的步长、根平移 XYZ、调试开关 |
| 输入骨骼 | 每骨骼 14 | 前 9 项为欧拉旋转、动画平移和缩放，余下位置保留上游布局 |
| 基础返回 | 每动态骨骼 7 | 局部平移 XYZ、旋转四元数 XYZW |
| 调试附加数据 | 每刚体 11 | 形状标识、尺寸、模型空间位置和四元数 |

每帧在纯动画姿势上合成动态增量，下一次采样前重新构建动画变换。首次采样、显式重置、步长达到 0.25 秒、根位置跳变达到 16 格或从无效帧恢复时，按当前位置零速复位。负缩放、越界缩放和要求等比缩放的骨骼可能触发可恢复错误。前端保留动画姿势，等待下一有效帧。

[PhysicsService](vibeview-core/src/main/java/vibeview/core/PhysicsService.java)最多维护 8 个世界，按会话 ID 路由并串行执行求解。关闭或切换视口时释放世界，服务每 30 秒清理闲置至少 120 秒的会话。打开请求最大 16 MiB。线框属于调试输出，不计入相机取景。

## 8. 导出兼容性与回读

单模型和批量导出共用 [exportModel.ts](vibeview-web/src/exportModel.ts)、[exportCompatibility.ts](vibeview-web/src/exportCompatibility.ts) 和 [ModelExport.java](vibeview-core/src/main/java/vibeview/core/ModelExport.java)。

1. 前端把原始成员放入请求 ZIP。选择编译格式时先请求 `/api/export/check`。服务为 `mxc` 和 `v3` 分别返回 `issues` 与 `confirmation`。每项记录原因、路径、名称及受影响的字段。
2. 遇到不兼容内容可以切换格式或明确确认舍弃。批量操作先按模型汇总，保留每个条目自己的确认值。确认值的 SHA-256 覆盖排序后的相对路径、文件大小、内容、目标格式及具体差异，不包含 ZIP 时间戳与临时预览图。
3. 写入前服务复算报告并核对 `X-YSM-Accept-Loss`。确认过期或缺失时返回 HTTP 409 和最新报告。通过后只修改请求的临时副本。资源缺失、JSON 损坏或编译失败仍需先修复源模型。
4. 成品通过对应路径回读后，桌面端写入所选目录并为重名文件编号，浏览器端接收字节下载。模型调试变量、当前动作与视口位移不会写进文件。

| 格式 | 保留内容与验证 | 主要差异 |
| --- | --- | --- |
| YSM v1、v2 | `LegacyExport` 分别写源文件容器，逐项回读检查 SHA-256，再编译检查渲染目标 | 未被清单引用的源文件也会打包。分享前检查文件列表。实际运行仍受目标模组版本限制 |
| YSM v3 | `V3Writer` 写入内部版本 32，`LegacyModelImporter` 回读标识和各目标 | 无 Jolt 字段，模型标识转为哈希，单个音效最多 4 MiB，压缩后最多 66 MiB |
| MXC | `PhysicsMxcCompiler` 绑定物理定义，`ModelExporter` 生成文件并校验标识、目标和物理字节 | 物理源文件与展开后的定义各限 10 MiB。优先使用作者缩略图，否则尝试生成 156 × 270 的待机首帧 |

两种编译格式均会检查玩家几何、动作分组、`anim_time_update` 和音效编码。当前支持 Ogg Opus 和 Vorbis。MXC 还会检查 `start_delay`、`loop_delay` 和 `override_previous_animation`。实际差异以 [ExportCompatibility.java](vibeview-core/src/main/java/com/elfmcys/ysm/format/parser/ExportCompatibility.java) 的逐项报告为准。

## 9. 测试与定位问题

| 要验证的改动 | 对应检查 |
| --- | --- |
| 表达式、控制器、移动、轮盘与导出交互 | `npm.cmd --prefix vibeview-web test` 运行 Node 测试，`run build` 另做类型检查与打包 |
| Java 文件桥、表达式、编译回读、物理 | Gradle `check` 包含 `checkDesktopFiles`、`checkPreviewExpression`、`checkModelExport`、`checkJolt` |
| 发行包启动、校验、配置恢复 | `desktop/test.mjs` 使用独立工作目录，检查包内文件和桌面进程 |
| 用户提供的物理样本 | Gradle 任务可传 `"-PphysicsSample=$physicsZip"`，其中 `$physicsZip` 是含单个模型、有效物理定义和动态骨骼的 ZIP 绝对路径。额外断言可能依赖样本结构 |
| 容器往返 | `node .\desktop\test-model.mjs --package $built --model $physicsZip --expect-mxc-physics --check-v3 --compare-readers` 适用于 MXC 可完整保存且 v3 仅损失 Jolt 的物理样本 |
| 总览内存 | `node vibeview-web/tools/check-gallery-memory.mjs <本地大包.ysm> [vibeview-web/dist-pages]`，比较打开、翻页、刷新与关闭后的 JS 堆及 Worker 数 |

可选的浏览器检查使用已安装的 Microsoft Edge 与独立的 Playwright Core。先完成第 2 节构建，在仓库根目录执行以下命令。指定 `YSM_TEST_PACKAGE` 可改用发行包内的服务和页面。

```powershell
npm.cmd install --prefix .build-tools/browser --no-save playwright-core@1.65.2
$env:NODE_PATH = (Resolve-Path -LiteralPath '.build-tools/browser/node_modules').Path
node --experimental-strip-types vibeview-web/tools/check-start.mjs .build-tools/browser/start
node --experimental-strip-types vibeview-web/tools/check-design.mjs .build-tools/browser/home home
```

排查时先记录输入格式、目标、几何、动作名、行为版本、复现时间和 UI 中的诊断信息。建议将同一套源文件分别导出后回读，对比第一处出现差异的状态、变量和骨骼，避免仅凭画面猜测原因。

- **网页能打开却无法加载容器。** 核对服务地址、`ysm.dll` 和 JAR 是否属于同一发行包。HTTP 413 通常表示请求或展开大小超过限制，415 表示请求类型错误。
- **动作或变量与预期不同。** 检查 `origin_ver`、函数路径、控制器过渡条件、覆盖值和 Molang 诊断，确认是否存在无法解释的程序。
- **物理只剩动画。** 检查是否选中 `player/main`、模型是否携带定义。HTTP 410 表示会话已过期。带 `X-YSM-Physics-Recoverable: 1` 的 422 代表当前帧无效，其他 422 需要查看服务返回的具体错误。
- **兼容性边界。** 预览使用本机模拟的查询、装备和环境输入。装备参与动作选择与查询，暂不额外绘制装备模型。独立回读能验证文件和字段，实际游戏中的选模、动作、声音、轮盘及物理表现仍需在目标模组版本下复验。
