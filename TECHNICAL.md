# YSM 工具箱技术说明

本文说明 **YSM-Tools v0.2.2 源码**。Windows x64 恢复依赖时请核对物理模块版本，旧版包可仅恢复基础模型库。使用方法见 [README](README.md)，上游项目和许可见 [第三方项目清单](THIRD_PARTY.md)。

## 各端如何共用核心

Windows x64、Windows ARM64、网页版和 Android 版使用同一套 [前端与模型逻辑](vibeview-web/src)。工作区先解析文件来源，再把解包、预览数据转换与编译提交给 Worker。三种前端构建的解包线程、物理线程、物理编译器、求解器、格式编解码器、模型与脚本编译器、音频模块应逐一具有相同的 SHA-256。主界面按平台保留不同的打开、刷新和保存适配。

`legacyArchive.ts` 在内存中按格式核验 MD5，再通过 Web Crypto 与流式解压校验各成员。MD5 仅用于发现损坏。文件名编码上限 8192 字节，包体和展开各限 256 MiB，最多 10000 个成员。大于等于 1 MiB 的归档优先使用专用 Worker，取消时终止任务。目录、ZIP 内部和单文件打开共用同一条路径。封装模型返回前移除 `source`，即使可以还原成员，也只能预览。

[共享格式模块](formats/README.md)由 TypeScript、TeaVM 和 WebAssembly 组成。YSM v3 和 MXC 可以在浏览器内独立读写，静态站点无需 Java 服务。Windows 上保留本机服务做文件授权、编译结果的独立回读和开发环境兼容。格式校验失败会直接返回错误，不会换一条读取路径重试。

## 1. 从输入到画面

```text
Windows 宿主 ── WebView2 消息 ──┐
                               ├── React 工作区 ── 目录索引 / 模型包 / 归档
浏览器或 Android 文件选择器 ──┘                │
                          ┌─────────────────────┴──────────────────┐
                 新旧源目录、ZIP、7Z、YSM v1/v2           YSM v3、MXC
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
| 共享格式 | [unpack.ts](vibeview-web/src/unpack.ts)、[packed](vibeview-web/src/packed/)、[formats](formats/) | 容器校验、几何和脚本编译、资源解码、写入与回读 |
| 桌面验证 | [Java 解析与写入](vibeview-core/src/main/java/com/elfmcys/ysm/format/parser/)、[历史格式读取](vibeview-core/src/main/java/com/elfmcys/ysm/natives/legacy/) | 复用 YSM 类库和 `ysm.dll`，提供独立读取与一致性检查 |
| 物理桥接 | [jolt.ts](vibeview-web/src/jolt.ts)、[physicsWorker.ts](vibeview-web/src/physicsWorker.ts)、[session.h](physics/session.h) | 同一物理配置编译器和 Jolt 世界。浏览器线程运行 WebAssembly，桌面另保留本机接口作兼容与对照 |

下文中的 TypeScript 文件均位于 `vibeview-web/src`。Java 主服务的包路径为 `vibeview-core/src/main/java/vibeview/core`。

## 2. 构建与运行

### 2.1 准备开发环境

使用 Windows x64、x64 JDK 17、Node.js 22.18 或更高版本和 npm。设置 `JAVA_HOME` 指向 JDK 根目录。Java 构建使用仓库的 Gradle Wrapper，前端使用 `package-lock.json` 固定依赖。首次构建需要下载依赖。

**恢复运行库**时请使用与当前物理接口匹配的 Windows 便携包，找到直接包含 `YSMToolbox.exe` 的文件夹。以下命令从源码仓库根目录执行，假设该文件夹名为 `YSMToolbox-Windows-x64`，位于仓库的同级目录。根据实际解压位置调整第一行。

```powershell
$package = (Resolve-Path -LiteralPath '..\YSMToolbox-Windows-x64').Path
node .\desktop\restore-dependencies.mjs --package $package
```

[恢复脚本](desktop/restore-dependencies.mjs)核对四份文件的 SHA-256，遇到不同版本的已有文件会中止，可在干净的源码目录中恢复。旧发行包的物理库不能与本版混用。如仅有之前版本的包，给上述命令加 `--base-only` 仅恢复 snap2 和 ysm.dll。先安装前端依赖，再按[物理模块说明](physics/README.md)执行 `node physics/prepare.mjs` 和 `.\physics\build-native.cmd`，之后构建共享模块。发行包使用精简后的 YSM 类库，保留运行所需的类和许可，省去内置模型、游戏资源和重复的原生文件。处理规则见 [runtime.mjs](desktop/runtime.mjs)。

| 发行包内位置 | 源码树中的位置 | 用途 |
| --- | --- | --- |
| `lib/ysm-3.0-snap2.jar` | `vibeview-core/libs/ysm-3.0-snap2.jar` | 格式定义、模型编译器、原生接口 |
| `lib/ysm-jolt-physics.jar` | `vibeview-core/libs/ysm-jolt-physics.jar` | 物理清单解析、校验与规格编译 |
| `native/ysm.dll` | `vibeview-core/native/ysm.dll` | 容器和媒体处理 |
| `native/toolbox-physics.dll` | `vibeview-core/native/toolbox-physics.dll` | Jolt 求解器及 JNI 桥接 |

### 2.2 编译并启动本机网页

先按[共享模块构建要求](formats/README.md)启用 Emscripten 4.0.19、CMake、Ninja 和 Python，并确保 Git、tar、curl 在命令路径中。建议先生成共享模块再执行完整测试。

```powershell
npm.cmd --prefix vibeview-web ci
node .\tools\build-shared.mjs
.\vibeview-core\gradlew.bat -p vibeview-core check installDist
npm.cmd --prefix vibeview-web test
npm.cmd --prefix vibeview-web run build
.\start-ysm-toolbox.bat
```

浏览器访问 [本机页面](http://127.0.0.1:17841/)，用 Ctrl+C 停止服务。启动脚本仅在缺少构建结果时尝试构建，修改代码后需重新运行对应的构建命令。单独调试 Windows 界面时可以跳过共享模块构建，本机 Java 服务会提供相应的兼容路径。静态网页和 Android 构建要求全部共享模块到位。测试独立网页版请用 `npm.cmd --prefix vibeview-web run build:pages`，再通过静态 HTTP 服务打开 `vibeview-web/dist-pages/`。

只验证一个容器时，可显式指定文件，避免 Gradle 的 `run` 任务使用外部上游仓库中的默认样例。

```powershell
$sample = (Resolve-Path -LiteralPath '.\sample.ysm').Path
.\vibeview-core\gradlew.bat -p vibeview-core run "-Psample=$sample"
```

### 2.3 构建 Windows 程序

还需 Visual Studio 的 x64 C++ 桌面开发工具、Windows SDK 和本机 WebView2 运行时。先完成上节编译并停止开发服务。使用未占用的输出名称。

```powershell
$name = 'YSMToolbox-v0.2.2-Windows-x64-local'
node .\desktop\build.mjs --java-home $env:JAVA_HOME --name $name
$built = (Resolve-Path -LiteralPath ".\releases\$name").Path
node .\desktop\test.mjs --package $built --registration --recovery
```

[打包脚本](desktop/build.mjs)使用已生成的 `vibeview-core/build/install/vibeview-core/lib` 与 `vibeview-web/dist`，通过 MSVC 编译 C++20 宿主，链接 WebView2 Loader，再用 `jlink` 生成裁剪的 Java 17 运行时。首次运行会下载并校验指定版本的 WebView2 SDK。已有缓存时可追加 `--offline`。同名目录或 ZIP 已存在时脚本会停止。产物包括可运行目录、目录内的 `SHA256SUMS.txt`、ZIP 及其 `.sha256` 文件。

需要安装程序时，可在便携版自检通过后单独生成安装 EXE。[安装包脚本](desktop/installer/build.mjs)按便携包校验清单验证输入，使用系统 .NET Framework 的 64 位 `csc.exe` 编译安装助手，首次运行通过 `curl.exe` 获取并核验 NSIS 3.13。输出需使用包目录以外、尚不存在的绝对路径。下次发版前需复核并登记上一版清单的 SHA-256，详见[安装、原位升级和隔离验收](desktop/installer/README.md)。

```powershell
$installer = Join-Path (Resolve-Path -LiteralPath '.\releases').Path "$name-setup.exe"
node .\desktop\installer\build.mjs --package $built --output $installer
```

桌面打包脚本只复制网页入口、构建后的 `assets` 和立绘目录内的使用说明，发布前仍应检查最终文件清单。首页、Windows 程序和 Android 的版本号统一读取 `vibeview-web/package.json`，更新时同步 npm 锁文件。

### 2.4 重建物理模块

`node tools/build-shared.mjs` 在缺少物理依赖时运行 `node physics/prepare.mjs`。脚本优先从同级 `YesSteveModel` 和 `YesSteveModel-Native` 仓库读取指定提交，未命中时下载到 `native-cache/git`，不改变现有仓库的分支或工作区。另会准备 JoltPhysics 和 yalantinglibs，核对补丁并生成 Java 消息类型、解析器和物理 JAR。

需要自行编译 Windows 的备用 JNI 求解器时，另需支持 C++23 的 MSVC 及对应依赖，见[物理模块说明](physics/README.md)。请先关闭占用 DLL 的进程。仅使用恢复脚本提供的 DLL 时无需执行本节命令。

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
| `/api/normalize/source` | 源模型请求 ZIP，用于独立解析对照 | 编译后的预览 JSON |
| `/api/audio`、`/api/audio/source` | 容器或请求 ZIP | 音效别名索引和分段数据 |
| `/api/export/check` | 请求 ZIP | MXC 与 v3 的兼容性报告 |
| `/api/export/mxc`、`/api/export/ysm-v1`、`/api/export/ysm-v2`、`/api/export/ysm-v3` | 共享写入器的成品加校验头，或供独立编译的源 ZIP | 成品校验、桌面保存结果或服务生成的模型字节 |
| `/api/physics/open`、`/api/physics/step/{id}`、`/api/physics/close/{id}` | 创建、步进、关闭 | 会话信息、二进制帧、HTTP 204 |

服务使用六个工作线程。模型文件操作由 `ModelWorkspace` 为每次请求建立临时目录，完成后清理。请求 ZIP 中的源文件统一置于 `model/`，可选生成图为根目录下的 `preview.png`。服务检查路径、重名项、展开长度和 CRC。请求体与解包后的模型文件各限 256 MiB，源文件最多 10,000 个，预览图单独限 16 MiB。

[模型定位](vibeview-web/src/modelLocation.ts) 先解析物理来源。Windows 宿主在 `/api/desktop/locate` 发送会话密钥、授权 ID 与相对路径。服务只接受仍有效的输入授权，检查真实路径、文件类型和重解析点后，由宿主打开资源管理器。网页使用 `startIn`，Android 目录定位使用当前文档树扫描得到的目录 ID。单个文档的 URI 仅用作系统目录选择器的初始位置提示。

## 4. 模型索引、加载和数据结构

[目录索引](vibeview-web/src/library.ts)先定位 `ysm.json`，再查找同时具有 `main.json` 和 `arm.json` 的旧版目录。普通文件归最近的模型根。总览以源模型目录为叶节点，在其上逐层合并为文件夹。包内成员同时记录逻辑路径和最外层归档，单个标签页可以重新扫描原位置，父标签关闭后仍可刷新。

[模型包读取](vibeview-web/src/modelPack.ts)识别 `ysm-pack.json` 和 `ysm-pack.png`，两者有一个即可。允许 ZIP 在根目录外再包一层同名或不同名的目录。名称和描述按工具箱语言 `zh_cn` 解析，缺少该语言时尝试 `en_us`，缺少字段时使用默认值。说明文件最多 1 MiB，PNG 最多 16 MiB、约 1600 万像素。封面按 52∶90 拉伸。说明或封面异常时仍可进入列表。

ZIP 和 7Z 在预览或打开时才读取。无标记的单模型直接打开，多模型显示合集。明确声明的包即使只有一个模型也保留目录。外层归档可含模型压缩包，其中声明的子包还能读取一层模型归档。跳过源目录里的备份 ZIP 和 7Z。7Z 使用 [sevenz-rust 适配器](vibeview-web/tools/sevenz.mjs)在独立 Worker 中按需加载，WASM 内存上限为 384 MiB。支持常见的未加密 COPY、LZMA 和 LZMA2 归档。

[分发包写入](vibeview-web/src/packWriter.ts)把选中条目的相对路径和资源写成 ZIP，根目录生成 `ysm-pack.json` 并可加入 `ysm-pack.png`。保留选中的原始容器字节和子目录。复用源模型的路径、重名、文件数和体积检查，文件内容在设备上处理。封装模型不会被转换为可编辑的源文件。

ZIP 标明 UTF-8 的文件名由 fflate 解码。未标记编码的文件名优先按严格 UTF-8 读取，失败时尝试 GB18030，以兼容中文 Windows 的 GBK 路径。均失败时保留 fflate 的单字节回退规则。路径安全和重名检查在解码后进行。

[模型 JSON 读取](vibeview-web/src/modelJson.ts)仅在解析副本中将字符串外的行注释、块注释替换为空白，保留换行和字符位置。清单同一对象中的重复字段会提示用户，预览沿用最后一次定义。源文件包仍保留原始内容，原模组的 Gson 编译器可能拒绝重复的映射键。

同一条目的并发加载共享 Promise，总览最多同时解码两份归档。最近使用缓存最多 10 个条目，按展开内容估计的上限为 64 MiB。刷新会取消旧任务，切走页面会释放预览绘制对象。此上限不覆盖已打开的标签、解码中间值、贴图或 GPU 显存。

[刷新逻辑](vibeview-web/src/sources.ts)为每个标签保留来源和包内路径。桌面授权由最后一个关联标签释放，浏览器文件句柄仅在当前会话使用。Android 的 [DocumentTree](android/src/DocumentTree.java) 持有系统授权，按需读取子文件并在最后一个关联标签关闭后释放。普通文件选择框返回快照时需要重选。刷新列表按路径、大小和修改时间统计增删变化，重新读取可见卡片以覆盖同大小、同修改时间的更改。刷新模型先解析新内容，成功后替换当前标签的数据，失败时保留旧模型。关闭标签会取消未完成的扫描并丢弃迟到的结果。

| 输入 | 读取路径 | 能否作为导出源 |
| --- | --- | --- |
| 目录、ZIP 或 7Z 中的源模型 | [raw.ts](vibeview-web/src/raw.ts) 读取 `files.player`、可选载具和投射物、几何、皮肤、动作、控制器、轮盘及函数 | 可以 |
| 旧版源模型 | 共用 `raw.ts` 按 `LegacyManifestBuilder` 的规则在内存中推断清单。读取同目录的 `main.json`、`arm.json`、根层皮肤及指定的动画文件。`info.json` 可补充名称、作者和轮盘条目。保留源文件集合，导出时不会写入推断的清单 | 可以 |
| YSM v1、v2 | 共享解包器校验全部成员后使用同一套新旧源模型读取逻辑。保留模型内的 `physics.json` | 仅阅览 |
| YSM v3 | `packed/v3Records.ts` 读取版本相关记录，`packed/v3Preview.ts` 生成预览数据和音效入口 | 仅阅览 |
| MXC | `packed/container.ts` 读取分块和清单，`packed/mxcPreview.ts` 解析各目标及物理定义 | 仅阅览 |

前端通过文件头区分各代容器。桌面独立读取时，`ModelFormat.detect` 先匹配 MXC 文件头，再交给 `LegacyContainerHeader` 识别三代 YSM。

[预览类型](vibeview-web/src/types.ts)中的 `Bundle.version = 1` 是预览数据结构版本。它与容器版本及脚本行为版本相互独立。每个 `Target` 持有骨骼、皮肤、按“组名/动作名”索引的动作、控制器和可选物理配置。只有源模型保留 `Bundle.source`，其中的原始文件用于导出。临时替代皮肤仅用于显示，修复导出问题应修改源清单或补齐实际资源。

## 5. 渲染与模型总览

### 骨骼和贴图

1. 源几何从 `minecraft:geometry[0]` 读取。点坐标变换为 `(-x, y, z) / 16`，旋转分量变换为 `(-rx, -ry, rz)` 后转弧度，欧拉顺序为 ZYX。父子节点的位置取绝对枢轴之差，动画平移在绑定姿势上叠加。
2. [faces.ts](vibeview-web/src/faces.ts) 按皮肤的 UV 区域缓存透明度，跳过全透明面和零面积面。六面不透明的方块启用背面剔除，反向壳单独处理。模型指定 `all_cutout` 或手动强制剔除时，六面含透明像素的方块也执行背面剔除。对同一骨骼上的闭合不透明方块，仅移除顶点完全重合、绕序相反的内部面。
3. 对负尺寸可能形成的内向壳，保留原始绕序并延后绘制，使用严格深度比较和多边形偏移。贴图使用最近邻采样，着色器把采样坐标限制在对应 UV 矩形的半像素内边界，减少相邻纹理渗色。渲染器请求抗锯齿和反向深度缓冲，实际能力取决于 WebGL 实现。
4. `Viewport.fit` 把可见网格包围盒的角点投影到相机坐标系，结合可用画面和视场计算距离。参考网格取模型最低点下方，跳跃和拖动物理时保持地面稳定。近远裁剪面随模型范围更新。切换工作标签保留相机参数，释放原视口与 WebGL 上下文。

**合并绘制**　[rigidBatch.ts](vibeview-web/src/rigidBatch.ts) 按材质合并至少八个可合批的刚性网格。顶点带有骨骼索引，每个世界矩阵占用浮点纹理中的四个像素。渲染前更新可见骨骼的矩阵，只有可见集合改变时才重排提交的索引。脚本独立着色、淡出或变换翻转绕序的网格保留单独绘制，避免影响相邻骨骼的材质或面朝向。

**组显隐**　[boneVisibility.ts](vibeview-web/src/boneVisibility.ts) 提供共享骨骼树构建、后代遍历、三态计算（`visible` / `partial` / `hidden`）和显隐切换纯逻辑，支持默认连同子组级联、取消级联单组微调、独显以及空容器父组下含网格子组全隐藏时一键恢复。[scene.ts](vibeview-web/src/scene.ts) 通过 `isPartVisible` 在 `buildMeshes`、`updatePartVisibility` 和 `applyEffects` 中统一判定每个网格的可见性，避免 `ysm.bone_transparency` 等脚本效果覆写手动隐藏；显隐只修改骨骼直属网格的 `mesh.visible`（保持 `Group` 节点可见），使“隐藏父组但单独打开某子组”与 `RigidBatches` / `LastDraw` 的 `traverseVisible` 保持一致，并在更新后刷新包围盒与重绘而不移动镜头。[PartVisibilityPanel.tsx](vibeview-web/src/PartVisibilityPanel.tsx) 为非姿态模式提供带祖先路径过滤的树形显隐面板，[Viewer.tsx](vibeview-web/src/Viewer.tsx) 按 `[target.id, geometry]` 隔离保存隐藏集，与 `PoseEditor` 双向同步，并在 `F5` 刷新时按新几何骨骼名过滤保留。

**键鼠设置**　[Settings](vibeview-web/src/Settings.tsx) 默认展开当前工作模式，搜索跨全部模式，清空后恢复原分组。[bindings.ts](vibeview-web/src/bindings.ts) 保留旧操作标识，按同一事件能到达的操作范围检查冲突。自由录制保留模型操作，暂时停用工作区命令。「同步鼠标到各模式」只复制平移、旋转、拖动缩放对应的三项，键盘和旋转球保持原绑定。见[偏好和冲突用例](vibeview-web/test/settings.test.mjs)及[设置回归](vibeview-web/tools/check-settings.mjs)。

**相机操作**　[canvas 事件处理](vibeview-web/src/scene.ts) 在按下时匹配当前模式和修饰键，优先使用明确指定的组合。默认左键旋转。右键在物理模式下抓取模型，在姿态模式下拖动骨骼或平移，其余模式平移。[旋转球](vibeview-web/src/CameraBall.tsx) 根据相机姿态投影三个坐标点，沿坐标轴对齐时保留目标点和轨道半径。

**原版光照近似**　[scene.ts](vibeview-web/src/scene.ts) 在透明裁剪前用世界坐标的屏幕导数求几何面法线。两束方向光与固定环境光在显示色空间调制 RGB，保留贴图 Alpha、骨骼染色、UV 边界和深度规则。开关使用视口独立的 uniform，预览卡片与导出缩略图保持原样。它不模拟全局光照、区块遮挡或第三方光影。

### 姿态编辑

[PoseRig](vibeview-web/src/poseRig.ts) 从绑定姿势、名称与层级识别人体。识别不足时，[姿态面板](vibeview-web/src/PosePanel.tsx) 回退到完整骨架，提供手动指派入口。[高级设置](vibeview-web/src/PoseAdvanced.tsx) 可逐项修改和恢复自动指派。[poseSettings.ts](vibeview-web/src/poseSettings.ts) 在 `posePresets` 中保存手工对应关系和四肢角度参数，按模型路径、目标 ID、几何键和骨架拓扑标识组合索引，保留最近修改的 80 组。姿势、骨架显隐和关节锁仅在本次姿态编辑期间保留。退出姿态时，部件显隐同步回原模式。见[界面和同名异骨架回归](vibeview-web/tools/check-pose-controls.mjs)。

[PoseEditor](vibeview-web/src/poseEditor.ts)在进入时复制当前局部变换、层级与已隐藏的部件集合（记入初始定格快照），包括已合成的动画、转头和物理结果。编辑期间视口停止推进动画，阻止迟到的 Jolt 结果覆盖编辑。退出后同步部件显隐并重绘原运行时。显隐只改变实际部件网格，避免隐藏单组时连带隐藏子组，同时通过 `boneVisibility.ts` 支持默认级联与三态计算。[叠加层](vibeview-web/src/poseOverlay.ts)按相机投影到 CSS 坐标并自行拾取，不插入模型节点。

[骨骼树](vibeview-web/src/PoseBrowser.tsx)分开记录部件显隐和骨架范围，并将级联开关拆分为「部件含子组」（默认开启，支持三态眼睛显示）和「骨架含子组」（默认关闭）。搜索可从完整层级加选，恢复预设保留部件显隐。[姿态布局](vibeview-web/src/posePanel.css)按面板实际高度切换滚动方式，达到 480px 时微调区可单独滚动。较矮的面板可用「骨骼树」跳到搜索框。窄视口下端点菜单折叠计数或移到底部，拾取测试需在切换名称、IK 或镜头后重新读取投影坐标。

FK 只旋转近端。开启 IK 和人体限角后，[关节求解器](vibeview-web/src/poseJoints.ts)对已映射、层级相连且两段有效的肩肘腕、髋膝踝在肩或髋的父坐标系内解三角形。相邻两段的夹角在伸直时为 0°，默认范围为 0° 至 150°。肘默认向后、膝向前，可绕上段轴调节方向。接近伸直时沿用上一帧弯曲平面。肩髋的摆动锥和轴向扭转以绑定姿为基准。负缩放通过矩阵换算，拖动只改旋转。祖先有非等比缩放时，世界坐标中的段长可随朝向改变。

人体限角下，屈膝取小腿在弯曲平面内的有符号投影角，侧摆为偏离该平面的角度，转向绕小腿轴旋转并保持踝点不动。侧摆和转向各允许 ±10°。FK 正面横拖小腿可侧摆，按住 Alt 横拖可转向。近正面横拖超过侧摆边界后，求解器逐渐减弱横移引起的额外屈膝，拖回起点可恢复原姿势。IK 保留转向，接近完全伸直、折叠或自定义夹角边界时会减小侧摆。屈膝和侧摆同时接近极限时，为保持踝点跟手，膝部角度可能随很小的位移快速变化。

定格或自由摆放后，数字框显示当前角度，包括负的屈膝角和超限值。滑块停在可调范围内，输入边界值可将该项调回边界。编辑单项保留其他超限角，回正只清除侧摆和转向。当前选中的膝部超限时，恢复人体限角会提示保留姿势。原本在范围内的侧摆仍受自定义两段夹角限制。

切换 IK、限角或骨架预设保留当前姿势。选择“取消角度锁定”后，FK 和 IK 都解除人体限角。手动锁定仍保留当前局部四元数，未锁的上级可带动整段，按“全部解锁”可一次清除手动锁。重新开启限角会保留原始角度，后续拖动按当前约束求解，负屈膝角可能在首次拖动时回到 0°。每次拖动从按下时的几何姿态求解，连续跟踪目标方向和角度，避免重复输入相同目标时漂移。目标过近时按弯曲上限保持最小可达距离。关闭限角、缺失映射或自选较长链时沿用通用求解，跳过重合枢轴，长链交替做前向和后向距离约束。视口或滑块的一次拖动只产生一条撤销记录。

在工程根目录执行 `node --test vibeview-web/test/pose-editor.test.mjs vibeview-web/test/pose-joints.test.mjs vibeview-web/test/pose-rig.test.mjs`。可先将环境变量 `YSM_POSE_SAMPLES` 设为含人体源模型目录或 ZIP 绝对路径的 JSON 数组。[实模用例](vibeview-web/test/pose-joints.test.mjs)读取 `main/idle` 的 0.37 秒帧，检查四肢伸直回弯、局部段长、膝部侧摆与转向、自由摆姿后恢复限角、未编辑关节、锁定及撤销重做。另见[真实视口验收](vibeview-web/tools/check-pose.mjs)。

### 截图与动画录制

[取景面板](vibeview-web/src/CaptureFraming.tsx)按视口比例存储选区。[LastDraw](vibeview-web/src/capture.ts)在绘制完成后保留相机、矩阵、材质、部件显隐和物理姿势。截图从该帧离屏分块渲染，读回后转换透明度，不调用时间轴或物理步进。卡片按 52∶90 合成，人物区域为 52∶70。

[单动画](vibeview-web/src/captureTimeline.ts)使用独立采样器与离屏视口，按输出帧号计算时间并同步当前隐藏的组。终点可执行脚本，不写重复帧。[自由录制](vibeview-web/src/captureSource.ts)只接收完成绘制的画面，使用实际时间戳。[编码器](vibeview-web/src/recordEncoder.ts)限制待处理帧，繁忙时统计跳过的画面。PNG 序列 ZIP 包含时间表。GIF 按厘秒计时。支持 WebCodecs 的设备还会检查 H.264 与 VP8 的编码和播放能力，分别封装无声 MP4 和 WebM。

两种录制窗口共用[回放保护](vibeview-web/src/RecordingActions.tsx)。Windows 检查本机页面的 `record.guard`，网页使用离开页面提示。两端发起下载后继续保护回放，直到用户点「我已保存」或确认放弃。安卓返回键检查相同状态，文档分块写入成功后自动清除保护。选位后中断写入会提示检查不完整文件，回放或截图预览保留供重试。

### 选模动画

[CatalogPreview](vibeview-web/src/catalog.ts)为每张卡片保留独立的时钟、变量和控制器状态。基础动作读取 `properties.preview_animation`，依次匹配原名、`main/`、`extra/` 和其他同名动作，失败时尝试 `idle`。悬停、移出、选中分别使用 `hover`、`hover_fadeout` 和 `focus`。总览静音。

卡片遵循 YSM 的 52 × 90 布局。`gui_background` 和 `gui_foreground` 覆盖整张卡片，角色画布位于两层之间，只占顶部 52 × 70。名称在最上层，居中叠在底部 20 个单位内，换行宽度为 45 个单位。窗口缩放时各层共享同一比例。`catalog.displayName` 从语言文件的 `metadata.name` 读取，优先使用 `zh_cn`，缺少该文件时尝试 `en_us`。没有译名时沿用清单名称。颜色和字形格式仅在显示时解析。

[选模相机](vibeview-web/src/catalogCamera.ts)使用固定正交投影，保留作者设计的进场偏移。按模组 `GuiFrameInput` 和 `RenderUtil` 的约定，默认身体朝向查询为 200°，相机围绕模型偏转 20°、俯视 10°。`properties.disable_preview_rotation` 为真时查询改为 180°，取消偏转和俯视并修正垂直位置。未记录此标志的旧包保持默认角度。宽高缩放分别计算，清单缺省或值为 0.7 时继承玩家主几何的对应值。可见卡片共用一个 WebGL 渲染器，绘制后把画面复制到各自的 2D 画布，避免为每个模型单独申请 WebGL 上下文。

## 6. 动画调度和 Molang

`Viewer.tsx` 通过 `runtime.ts` 的 reducer 接收播放、拖动、输入、模式切换和逐帧事件。打开详情默认显示静态姿势。手动点播、游戏模拟和总览共用控制器调度器。普通点播按前置并行层、所选动作、后置并行层的顺序采样，跳过玩家级初始化和更新脚本。直接选中并行动作时单独播放。总览将选模动作及交互放在两组并行层之间。详情视口在同一个帧回调内采样并绘制，静止时由输入、资源变化或物理回包触发重绘。参数面板通常每秒刷新至多 24 次，交互、动作切换、末帧和音效单独触发同步。总览由 `clock.ts` 调度。页面隐藏时暂停帧驱动，恢复时重新计时。

### 一次模拟更新

1. `travel.ts`、`gameplay.ts` 和 `world.ts` 建立移动、装备、状态效果与环境查询。手动覆盖值优先。新建玩家模拟时执行一次 `@player_init`，随后执行 `@player_update`，其第一个参数指示该步是否推进。
2. [controller.ts](vibeview-web/src/controller.ts)按目标发现控制器。玩家主要顺序为前置并行层、主动作、持物及交互叠加层、额外动作与界面层、后置并行层、护甲层。后面的控制器能读到本步前面控制器写入的变量。载具和投射物有独立的控制器顺序。
3. 先用上一采样状态计算 `query.any_animation_finished` 与 `query.all_animations_finished`，再按声明顺序选择首个命中的过渡条件。切换时先退出子状态，再运行旧状态的 `on_exit` 与新状态的 `on_entry`。同一次求值记录已访问状态，避免空状态反复跳转，`ysm-entry-` 子控制器最多进入五层。
4. `scheduler.ts` 为每条轨道记录进入时刻、混合时长、循环方式和请求标识。普通入场混合延后轨道时间轴，内置起跳允许动作与混合同步开始。`travel.ts` 用同一条跳跃轨迹预测触地时刻，最后 0.1 秒逐渐淡出空中姿势，触地即由地面动作接管。若首轮跳跃还剩不超过 0.2 秒，仅保留原时钟上的时间轴指令和音效，再次起跳时中断。自定义主控制器与手动点播按自身规则处理。
5. [layers.ts](vibeview-web/src/layers.ts)二分查找关键帧，使用前一帧的 `post` 和后一帧的 `pre`，支持线性与 Catmull–Rom 插值。[pose.ts](vibeview-web/src/pose.ts)逐骨骼、逐轴混合，跟踪已写入的通道和过渡起点。动画轨道按骨骼原名精确绑定，找不到的骨骼跳过。支持固定时长和分段 `blend_transition` 曲线。循环边界先采样末帧，越过边界再进入下一轮。
6. `timeline.ts` 根据已跨过的时间区间触发脚本和声音。拖动进度时从运行时检查点重算，跳过补播音效。详情音效默认关闭，开启后由 `SoundPanel.tsx`、`audio.ts` 按需载入，音效入口统一为 `SoundBank`。源模型和现代 v1/v2 直接读本地文件，桌面服务解析的模型由 `PreviewAudio` 按需读取媒体。

### 脚本求值

- [molangParser.ts](vibeview-web/src/molangParser.ts)将受支持的表达式解析为语法树，[expression.ts](vibeview-web/src/expression.ts)解释执行。分支只计算被选中的一侧，支持块、循环、`for_each`、`return`、`break` 和 `continue`。每次顶层执行有 65,536 次节点求值预算，计数型循环最多 1,024 次。
- `properties.origin_ver` 决定指令语义。声明低于 3.0 时，数组中各条指令有独立局部变量和返回边界。3.x 将同组指令作为一个程序，并保留语句分隔。开启 `merge_multiline_expr` 时源文件解析先按换行合并。源模型缺省使用 3.x 语义，v3 导出缺省写入 2.6.5。跨格式排查时首先核对这个差异。
- 函数目录默认为 `functions/`，也可通过 `files.function_path` 设置。文件 `sum.molang` 可用 `fn.sum(...)` 调用。调用帧独立保存 `args` 和 `t.*`，同一实例共享 `v.*` 与 `roaming.*`。同名控制器处理函数取首个匹配项。脚本可通过 `ctrl.set_animation`、`ctrl.set_beginning_transition_length` 和返回状态控制当前轨道。
- 手动覆盖与脚本写值分开保存。未定义的 `v.size` 直接作为缩放时，该轴沿用输入姿势，初始值为 1。表达式 `v.size ?? 2` 显式指定缺省值，手动覆盖的 0 仍为有效数值。取消覆盖后使用脚本最近写入的值。 未赋值的 `v.roaming.*` 与 `roaming.*` 均按模组的数值槽位读取为 0，空值合并 `??` 保留此值。
- `perlin.ts` 提供 Perlin 噪声，`dynamics.ts` 管理一阶与二阶响应。它们独立于 Jolt。Java 的 `PreviewExpression` 优先使用表达式源码，缺少源码时尝试从已编码程序恢复。无法还原的字节码保留格式和载荷，由 `diagnostics.ts` 标记，前端不直接执行这类载荷。
- `wheel.ts`、`WheelPanel.tsx` 和 `wheelLayout.ts` 处理 `extra_animation`、分类和按钮表单。动作通过 `player.cap` 进入叠加层。表单读写使用同一 Molang 环境，八边形分区的空位与分隔缝不触发动作。

### 详情动画调试

[animationDebug.ts](vibeview-web/src/animationDebug.ts) 按目标和播放方式组合自定义层与原有调度顺序。前置层排在主动作之前，后置层排在模型原有轨道之后。后续控制器可能调用的动作根据声明保守避重，允许用户显式覆盖。每个自定义层持有独立的槽名和播放器时钟。保存配置只写入来源、名称、前后位置、顺序与允许重复的选择。

[controller.ts](vibeview-web/src/controller.ts) 使用同一个状态推进函数处理自动、切换和锁定。通过当前根槽和子控制器名称区分锁定范围，退出顺序从子到父。跟踪只读取解释器已经返回的值，记录每条边最先读到的 32 个不同键，命中即停止。函数指令日志每次调用最多显示 64 项。

详情页 [PoseMixer](vibeview-web/src/pose.ts) 留存当前轨道采样。调整倍率、静音、独播或重排时重用已采样值。新加入的轨道从编辑时刻启动，显式拖动时间轴后按调整后的队列从起点重建。总览、选模录制和导出不接收调试配置。见[调试回归](vibeview-web/test/animation-debug.test.mjs)及[实际画面检查](vibeview-web/tools/check-animation-debug.mjs)。

## 7. 两种移动输入与物理求解

**游戏模式。** `MovementPad.tsx` 和 `useJoystick.ts` 统一键盘、摇杆与触控动作。斜向输入归一化，摇杆幅度参与速度计算。`travel.ts` 根据朝向积分世界坐标，跳跃按每秒 20 个游戏刻计算并在刻间插值。视口另算一个有界的弹簧偏移，步行、疾跑、飞行有不同的移动幅度。松手回位只影响显示，不反向写入查询、累计里程或 Jolt 根位置。

键盘 `F`、视口按钮和触控按钮按当前状态切换创造飞行、鞘翅飞行、地面。创造飞行 `fly` 的悬停目标为视口内玩家参考高度的 9%。鞘翅飞行 `elytra_fly` 设置 `query.is_gliding`，默认以水平 12 格/秒、垂直 −2 格/秒滑翔。临时鞘翅只在胸甲栏未设置时提供给装备查询和动作控制器。匍匐与游泳分别驱动 `climbing` / `climb` 和 `swim_stand` / `swim`，匍匐保留接地状态。趴姿低于地网时由渲染层校正，重新取景时保留起身所需的空间。

**物理模式**　默认鼠标在视口内任意位置按右键抓取模型，按左键旋转相机。单指触屏只在按下时的射线命中模型包围盒时抓取，从包围盒以外起滑则旋转相机。抓取时视口暂停轨道相机操作，将屏幕位移投影到通过模型中心、朝向相机的平面。`physics.ts` 求解阻尼弹簧，松手时保留速度并逐步回中。模型局部平移经身体偏航变换到世界坐标，提供位置、位置差、地速与垂直速度。拖动不会改变角色朝向。

### Jolt 帧协议

只有游戏或物理模式的 `player/main` 启动 Jolt。前端提交绑定骨骼和源 JSON 或已编译定义。`PhysicsCompiler` 根据绑定姿势按前序构建骨骼映射。后续帧使用物理世界返回的顺序。每个会话最多保留一个进行中的步进请求，等待期间更新最新姿势，避免排队回放过时输入。播放时在下一次采样合成最新完成的物理结果。暂停后到达的末次结果可触发一次重绘。碰撞体按形状合批绘制。

Vite 只在用户进入相应模式时加载独立 Worker。TeaVM 编译的 `PhysicsCompiler` 校验骨骼与配置，Emscripten 构建的 Jolt 负责逐帧求解。单个会话拥有自己的 WebAssembly 内存。切换模式、关闭标签或取消加载都会终止对应线程。桌面 JNI 和 WebAssembly 共用 C++ 步进与碰撞体快照逻辑，轨迹差异见[物理验证](physics/VALIDATION.md)。

| 数据 | 小端 Float32 个数 | 含义 |
| --- | --- | --- |
| 输入帧头 | 5 | 秒为单位的步长、根平移 XYZ、调试开关 |
| 输入骨骼 | 每骨骼 14 | 前 9 项为欧拉旋转、动画平移和缩放，余下位置保留上游布局 |
| 物理参数 | 每个源 1，无源时 0 | 按声明顺序追加，初始值由会话保存，动态值在动画采样后求得。上游参数计划负责展开和限值检查 |
| 基础返回 | 每动态骨骼 7 | 局部平移 XYZ、旋转四元数 XYZW |
| 调试附加数据 | 每刚体 11 | 形状标识、尺寸、模型空间位置和四元数 |

每帧在纯动画姿势上合成动态增量，下一次采样前重新构建动画变换。首次采样、显式重置、步长达到 0.25 秒、根位置跳变达到 16 格或从无效帧恢复时，按当前位置零速复位。负缩放、越界缩放和要求等比缩放的骨骼可能触发可恢复错误。前端保留动画姿势，等待下一有效帧。

[PhysicsService](vibeview-core/src/main/java/vibeview/core/PhysicsService.java)最多维护 8 个世界，按会话 ID 路由并串行执行求解。关闭或切换视口时释放世界，服务每 30 秒清理闲置至少 120 秒的会话。打开请求最大 16 MiB。线框属于调试输出，不计入相机取景。

## 8. 导出兼容性与回读

单模型和批量导出共用 [exportModel.ts](vibeview-web/src/exportModel.ts) 和 [exportCompatibility.ts](vibeview-web/src/exportCompatibility.ts)。

源文件包由 [legacyWriter.ts](vibeview-web/src/legacyWriter.ts) 写入。原始文件合计达到 1 MiB 时优先使用 [独立线程](vibeview-web/src/archiveWorker.ts)。写完回读，核对版本、文件名、长度及逐字节内容。Windows 客户端再用 `X-YSM-Verify-Source: 1` 交给本机服务验证同一份成品，并检查编译结果。缺少浏览器写入能力时，桌面开发环境保留原 Java 写入路径。封装模型只读。

源模型依赖 `ysm.json`、含子目录，或缺少根层 `main.json`、`arm.json` 时，[legacyLayout](vibeview-web/src/exportCompatibility.ts) 会提示旧版读取限制。用户可以选择编译格式或明确确认仅封装。源文件保留原目录，不会自动改写为老版本模型。

网页版使用下载。Android 的 [页面](vibeview-web/src/androidSave.ts) 通过专用消息端口连接 [系统保存对话框](android/src/DocumentSave.java)。用户选择文档后，页面每次发送最多 96 KiB 的数据并等待确认，最后一块写入且输出流关闭后才报告成功。页面不接收设备路径或文档 URI。

**操作反馈**　[详情](vibeview-web/src/Viewer.tsx)和[总览](vibeview-web/src/LibraryPanel.tsx)分别持有 [useFeedback](vibeview-web/src/FeedbackNotice.tsx)。切换标签或模式会清除旧消息。弹窗内通过 Portal 显示，关窗后沿用原起始时间。绿色成功提示 1500 ms，黄色警告和红色失败提示各 5200 ms。[底部细条](vibeview-web/src/feedback.css)从左侧固定，按剩余时间线性收缩。相同消息在有效期内不会重新计时。

[保存流程](vibeview-web/src/exportShared.ts)区分 `requested`、`saved`、`cancelled`。[导出提示](vibeview-web/src/exportFeedback.ts)区分下载请求和写入完成，取消选址时不发成功消息。部分失败、舍弃内容或未完成时，后续下载仍保留警告。短提示只概括失败原因，路径及原始诊断留在导出窗口。

编译格式走 [共享写入器](vibeview-web/src/packed/produce.ts)。网页和 Android 可直接生成、校验并保存，Windows 会额外调用 [ModelExport.java](vibeview-core/src/main/java/vibeview/core/ModelExport.java) 回读。

1. [inspect.ts](vibeview-web/src/packed/inspect.ts) 在 Worker 中读取源文件，分别对 `mxc`、`v3` 生成 `issues` 与 `confirmation`。每项记录原因、路径、名称及受影响的字段。
2. 遇到不兼容内容可以切换格式或明确确认舍弃。批量操作先按模型汇总，保留每个条目自己的确认值。确认值的 SHA-256 覆盖排序后的相对路径、文件大小、内容、目标格式及具体差异，不包含 ZIP 时间戳与临时预览图。
3. 开始编译时重新读取并校验确认值。确认缺失或过期会返回最新报告，阻止本次保存。确认只适用于当前输入和目标格式，舍弃操作只修改内存副本。缺失的必需资源、无效 JSON 和编译错误仍需先解决。
4. 写入器回读输出数据。桌面端附 `X-YSM-Verify-Compiled: 1` 与 `X-YSM-Model-Id` 提交成品，独立验证后保存或返回 204。桌面端给重名文件编号，网页和安卓按批次保存 ZIP。模型调试变量、当前动作与视口位移不会写入文件。

缺少共享编译器的本机开发构建可以使用 Java 服务编译。该路径对请求 ZIP 执行 `/api/export/check`，并在导出时复算 `X-YSM-Accept-Loss`。缺少确认时会返回 HTTP 409 和最新报告。

| 格式 | 保留内容与验证 | 主要差异 |
| --- | --- | --- |
| YSM v1、v2 | 共用写入器逐字节回读，Windows另用 `LegacyExport` 校验摘要和渲染目标 | 未被清单引用的源文件也会打包。分享前检查文件列表。实际运行仍受目标模组版本限制 |
| YSM v3 | `v3Writer.ts` 写入内部版本 32，解码并校验数据摘要。未声明时按 2.6.5 选择行为级别 | 无 Jolt 字段，模型标识转为哈希，单个音效最多 4 MiB，压缩后最多 66 MiB |
| MXC | `mxcWriter.ts` 写入模型与物理定义，回读标识、清单和每个目标的数据。来源版本缺省为 3.0.0 | 容器限 128 MiB。物理源文件与展开后的定义各限 10 MiB。优先使用作者缩略图，否则尝试生成 156 × 270 预览 |

两种编译格式均会检查玩家几何、动作分组、`anim_time_update` 和音效编码。当前支持 Ogg Opus 和 Vorbis。MXC 还会检查 `start_delay`、`loop_delay` 和 `override_previous_animation`。详见[共享格式实现与检查](formats/README.md)。

**带 Jolt 物理的 MXC**　网页和 Java 导出器均按上游 `ModelData.proto` 将第 4 字段写成 `map<string, PhysicsModel>`，仅在玩家目标写入 `main` 键。预览会把内层定义交给求解器。键名不受支持、出现多个条目或其他目标携带物理时，会显示该目标的物理诊断，仍可查看其余有效内容。

本工具仍可读取旧版直接把物理定义写在第 4 字段的 MXC。若要在采用上述映射的上游版本中使用这类文件，请从原始模型目录或 ZIP 重新导出 MXC。没有物理定义的 MXC 不受此项变更影响。

## 9. 测试与定位问题

| 要验证的改动 | 对应检查 |
| --- | --- |
| 表达式、控制器、移动、轮盘与导出交互 | `npm.cmd --prefix vibeview-web test` 运行 Node 测试，`run build` 另做类型检查与打包 |
| 模型特效、透明截图、部件显隐 | `node vibeview-web/tools/check-visual.mjs` 串行运行三项浏览器回归 |
| Java 文件桥、表达式、编译回读、物理 | Gradle `check` 包含 `checkDesktopFiles`、`checkPreviewExpression`、`checkModelExport`、`checkJolt` |
| 发行包启动、校验、配置恢复 | `desktop/test.mjs` 使用独立工作目录，检查包内文件和桌面进程 |
| 用户提供的物理样本 | Gradle 任务可传 `"-PphysicsSample=$physicsZip"`，其中 `$physicsZip` 是含单个模型、有效物理定义和动态骨骼的 ZIP 绝对路径。额外断言可能依赖样本结构 |
| 容器往返 | `node .\desktop\test-model.mjs --package $built --model $physicsZip --expect-mxc-physics --check-v3 --compare-readers` 适用于 MXC 可完整保存且 v3 仅损失 Jolt 的物理样本 |
| 总览内存 | `node vibeview-web/tools/check-gallery-memory.mjs <本地大包.ysm> [vibeview-web/dist-pages]`，比较打开、翻页、刷新与关闭后的 JS 堆及 Worker 数 |
| 跨端文件和触控 | [独立站点检查](vibeview-web/tools/check-standalone.mjs) 和 [多平台验收](docs/跨平台发布.md#验收) |

可选的浏览器检查使用已安装的 Microsoft Edge 与独立的 Playwright Core。先完成第 2 节构建，在仓库根目录执行以下命令。指定 `YSM_TEST_PACKAGE` 可改用发行包内的服务和页面。

```powershell
npm.cmd install --prefix .build-tools/browser --no-save playwright-core@1.65.2
$env:NODE_PATH = (Resolve-Path -LiteralPath '.build-tools/browser/node_modules').Path
node --experimental-strip-types vibeview-web/tools/check-start.mjs .build-tools/browser/start
node --experimental-strip-types vibeview-web/tools/check-design.mjs .build-tools/browser/home home
```

### 图形回归

完成第 2.2 节的前端依赖、共享模块和 Java `installDist` 构建，确认 `JAVA_HOME` 指向 JDK 17，已安装支持 WebGL 2 和半浮点颜色缓冲的 Microsoft Edge，并按上文准备 Playwright Core。可从仓库根目录运行以下命令，也可在其它目录用脚本绝对路径调用。

```powershell
node vibeview-web/tools/check-visual.mjs
```

[统一入口](vibeview-web/tools/check-visual.mjs)自动查找 `.build-tools/browser/node_modules`，运行期间无需安装依赖或下载浏览器。它依次检查[模型特效与截图](vibeview-web/tools/check-effect-render.mjs)、[自定义着色器、透明边缘与高分屏](vibeview-web/tools/check-effect-shaders.mjs)、[部件显隐、取景、录制和刷新](vibeview-web/tools/check-part-visibility.mjs)。任一项失败即停止并返回非零退出码。Node 单元测试仍用 `npm.cmd --prefix vibeview-web test` 单独运行。

每次运行在 `.build-tools/browser/visual-*` 新建目录，保留截图、检查结果和本次构建的网页。部件显隐检查使用本机开发服务及这份网页，统一入口忽略 `YSM_TEST_PACKAGE`，不读取或覆盖已有的 `dist`。开始和结束时均校验网页与源码是否一致。需要集中存放结果时，可将 `YSM_VISUAL_OUTPUT` 设为仓库 `.build-tools` 内的子目录。

### 故障定位

排查时先记录输入格式、目标、几何、动作名、行为版本、复现时间和 UI 中的诊断信息。建议将同一套源文件分别导出后回读，对比第一处出现差异的状态、变量和骨骼，避免仅凭画面猜测原因。

- **网页能打开却无法加载容器。** 核对服务地址、`ysm.dll` 和 JAR 是否属于同一发行包。HTTP 413 通常表示请求或展开大小超过限制，415 表示请求类型错误。
- **动作或变量与预期不同。** 检查 `origin_ver`、函数路径、控制器过渡条件、覆盖值和 Molang 诊断，确认是否存在无法解释的程序。
- **物理只剩动画。** 检查是否选中 `player/main`、模型是否携带定义。HTTP 410 表示会话已过期。带 `X-YSM-Physics-Recoverable: 1` 的 422 代表当前帧无效，其他 422 需要查看服务返回的具体错误。
- **兼容性边界。** 预览使用本机模拟的查询、装备和环境输入。装备参与动作选择与查询，暂不额外绘制装备模型。独立回读能验证文件和字段，实际游戏中的选模、动作、声音、轮盘及物理表现仍需在目标模组版本下复验。
