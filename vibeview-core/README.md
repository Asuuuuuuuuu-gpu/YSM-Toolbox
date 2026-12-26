# YSM 工具箱 · 桌面模型服务

本目录提供 Windows 的 Java 17 本机服务、独立读取器、命令行检查器和原生物理接口。正常发布构建中的预览与打包逻辑见 [共享格式模块](../formats/README.md)。运行本目录中的命令前，先按[技术说明](../TECHNICAL.md)恢复四个运行库。

```powershell
$env:JAVA_HOME = 'C:\Program Files\Zulu\zulu-17'
.\gradlew.bat run "-Psample=D:\models\example.ysm"
```

默认输入是相邻 YesSteveModel 仓库中的 v32-origin33-single.ysm。可以传入自己的文件，或通过 nativeLib 指定待验证的 DLL。相对路径以本目录为基准。

```powershell
.\gradlew.bat run "-Psample=D:\models\example.ysm"
.\gradlew.bat run "-PnativeLib=D:\build\ysm.dll"
```

检查器使用 NativeRuntime.load 核对 ABI。ModelFormat 先判断 MXC 专属文件头，再用 LegacyContainerHeader 区分 YSM v1、v2、v3。v1 和 v2 通过 NativeArchive 取得源文件视图，经 ModelParser 编译后读取。v3 由 LegacyInspection 在原生缓冲区有效期内读取几何和媒体。更新 YSM 版本后需要重新编译并回归这些接口。

## 预览音效

`PreviewBundle` 提供音效数量、动作音效关键帧和控制器入场事件。V3 的历史控制器字段在读取时单独适配，详见 [V3 对照](V3-对照.md)。使用本机兼容路径时，前端按需请求 `POST /api/audio` 读取已封装模型，或通过 `POST /api/audio/source` 读取需要编译的旧版源模型。普通源模型可直接从已选择的文件播放。

[PreviewAudio](src/main/java/vibeview/core/PreviewAudio.java) 按媒体标识去重，按顺序流式返回 Ogg Opus 数据和 JSON 别名索引。各分段使用数字编号，模型提供的音效名只用来查表。音频总量限制为 256 MiB。复验步骤见[桌面版测试](../desktop/README.md)。

## Jolt 物理预览

`libs/ysm-jolt-physics.jar` 提供 Java 主线 `9f11443` 的物理解析、参数展开、校验和规格编译。`native/toolbox-physics.dll` 通过独立 JNI 接口接收动画骨骼帧，和负责容器的 `native/ysm.dll` 分开加载。解析和求解均在本机完成。详见[物理模块说明](../physics/README.md)。

运行 `.\gradlew.bat checkJolt "-PphysicsSample=$physicsZip"` 可验证指定 ZIP 的固定轨迹，`$physicsZip` 为本机文件绝对路径。未提供时运行内置合成测试。

## 独立导出

YSM v3 未声明来源版本时按 2.6.5 选择行为级别，详见 [v3 格式对照](V3-对照.md)。MXC 默认使用 3.0.0，支持 [Jolt 物理定义](../physics/MXC.md)。

Windows 版把共享写入器生成的文件交给服务验证。源文件包使用 `X-YSM-Verify-Source: 1`，编译包使用 `X-YSM-Verify-Compiled: 1` 和模型标识。服务回读成功后才保存到用户选择的目录，或返回仅校验成功的响应。下面的请求 ZIP 说明适用于需要单独调用服务编译的场景。


`POST /api/export/check` 使用相同的源模型 ZIP，在本地返回 `mxc` 和 `v3` 两个检查结果，各含 `issues` 与 `confirmation`。每项包括类别、路径、名称和字段。未发现不兼容项时确认值为空。服务只在临时目录解包检查，不向用户目录写入文件。

[导出器](src/main/java/vibeview/core/ModelExport.java)在实际写入前重复核查。涉及内容损失时，前端在用户确认后发送该格式的 `X-YSM-Accept-Loss`。服务核对源文件路径和字节、所选格式和差异清单，仅根据服务端复算的内容处理临时副本。确认缺失或过期会返回 HTTP 409 和新检查结果，不会调用桌面保存或返回模型。v1、v2 直接打包完整源文件，不接受舍弃指令。详见[兼容性检查](src/main/java/com/elfmcys/ysm/format/parser/ExportCompatibility.java)和[交互测试](../vibeview-web/tools/check-export-compatibility.mjs)。

本地服务接收 `POST /api/export/mxc`、`POST /api/export/ysm-v3`、`POST /api/export/ysm-v2` 和 `POST /api/export/ysm-v1`。请求使用 `application/octet-stream`，内容是将模型源文件放在 `model/` 下的 ZIP。生成的预览图位于根目录 `preview.png`。服务只在每次请求独立的临时目录内读写。成功响应包含文件字节、模型标识、预览图来源和转换诊断条数。

现代模型从 `model/ysm.json` 读取清单。仅有 `main.json` 和 `arm.json` 等历史布局的文件夹和 ZIP 通过 `POST /api/normalize/source` 获取预览。源目录和 v1、v2 容器都由 YSM 的 [LegacyManifestBuilder](https://github.com/YesSteveModel/YesSteveModel/blob/81509d78878d374338ff55edcbc4a72fcce59eeb/src/main/java/com/elfmcys/ysm/format/parser/LegacyManifestBuilder.java) 推断缺失的清单，推断结果只用于编译。

- MXC 复用 `ModelParser.compile`、`ModelExporter.export` 与 `ManagedContainer.verifyFile`。有 `files.player.physics` 的模型额外通过 `PhysicsMxcCompiler` 编译、绑定和回读物理定义。构建引入 FML Core 和 NightConfig，以满足 snap2 写入器加载时的类型依赖。独立进程中的 `net.minecraft.util.StringUtil` 仅提供 1.20.1 写入器所调用的空编码检查。模组内运行应由游戏提供此类。
- v1、v2 以关联项目的 [LegacyRawBundleFixture](https://github.com/YesSteveModel/YesSteveModel/blob/81509d78878d374338ff55edcbc4a72fcce59eeb/src/verification/test/java/com/elfmcys/ysm/testutil/LegacyRawBundleFixture.java) 为格式参考，按成员流式写入。先逐个比对原生读取器回读的 SHA-256，再重新编译并检查各渲染目标。
- v3 使用本项目的 [V3Writer](src/main/java/com/elfmcys/ysm/format/parser/V3Writer.java)，固定写入内部版本 32。字段顺序参照 [v3 解码器](https://github.com/YesSteveModel/YesSteveModel-Native/blob/d8bddc21b93975880e69f4407dcd791d0f55ae3a/modules/legacy/src/v3/container/decoder.cc)、[历史测试说明](https://github.com/YesSteveModel/YesSteveModel-Native/blob/d8bddc21b93975880e69f4407dcd791d0f55ae3a/modules/test/data/legacy_historical_fixtures.md)和[分块测试向量](https://github.com/YesSteveModel/YesSteveModel-Native/blob/d8bddc21b93975880e69f4407dcd791d0f55ae3a/modules/test/data/legacy_v3_dynamic_vector.md)。复用 snap2 源文件解析与几何构建，按历史协议封装 Zstd 数据。导出后用 `LegacyModelImporter.stage` 重新导入，并检查模型标识和全部渲染目标。移植的编解码逻辑已附上 Apache 2.0 许可和 CityHash 原始许可。
- 原版 v3 写入器的标识生成规则未确认。工具箱对实际读取的源资源使用 `ModelHashCanonicalizer`，取前 16 字节写成 32 位十六进制标识。导入后按上游约定补零。相同输入的标识稳定，随机字段和导出时间会令文件字节不同。此标识可能与游戏导出的文件不同。

运行 `.\gradlew.bat checkModelExport` 验证中文文件名、两种预览图来源、署名、四种导出格式的内容标识、Jolt 物理配置、v3 行为版本、多块压缩和控制器、非法路径拒收和临时目录清理。

默认样本包含 player 目标，main 与 arm 各一根骨骼，一张 1×1 WebP 皮肤和七个动画。输出包括时间轴指令解码得到的 AST 根节点数量、实际解码的 RGBA 字节数，以及上游 Molang 前端返回的带位置诊断。该检查仅统计动画时间轴上的程序。五份历史样本均来自 YesSteveModel/src/verification/test/resources/molang-instruction-fixtures。样本内包含错误表达式和引号边界用例，退出成功表示完成读取，表达式诊断仍需单独核对。

当前验证使用发行包中的 Windows DLL。源码构建通过相邻 YesSteveModel-Native 仓库的 `bootstrap.cmd build native` 入口执行，已下载的依赖保存在工程的 `native-cache/conan` 目录。
