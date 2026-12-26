# YSM 工具箱所用项目与第三方声明

本文列出各端使用的组件。`lib/`、`native/`、`web/`、`runtime/` 和 `licenses/` 均相对 Windows 安装目录或便携包根目录。用户无需另行安装构建工具。

- Windows x64 和 ARM64 兼容版分别使用对应架构的 WebView2 静态加载器。后者通过 Windows 11 的 x64 仿真运行 Java 服务与原生模型库。
- 各端共用 React、React DOM、Scheduler、Three.js、fflate、sevenz-rust 和 [@noble/hashes 2.0.1](https://github.com/paulmillr/noble-hashes)（MIT，用于 MD5、SHA-256、BLAKE3 等数据校验）。同一组 Worker 和编译模块负责模型、音频与 Jolt 物理。许可位于网页 `viewer/licenses.txt`、APK 内 `assets/licenses.txt` 和 Windows 包的 `licenses/`。
- Android 界面使用系统 WebView 和文件选择器。构建使用 [Android 构建工具](https://android.googlesource.com/platform/tools/base/) 的 AAPT2 8.7.3、[D8 / R8](https://r8.googlesource.com/r8/) 8.7.18、[apksig](https://android.googlesource.com/platform/tools/apksig/) 8.7.3 和 [Robolectric android-all](https://repo.maven.apache.org/maven2/org/robolectric/android-all/9-robolectric-4913185-2/) 的 API 28 编译接口。工具与编译接口只在构建机使用。下载地址和 SHA-256 见 `android/build.mjs`。

项目与上游独立维护。各组件沿用自己的版权和许可。查阅全文时，请同时保留包内的 `licenses/`、`runtime/legal/`、各 JAR 的 `META-INF/` 和 YSM JAR 根目录的 `LICENSE`、`NOTICE.md`、`licenses/`。下列清单不能替代这些原文。

## 1. 模型读写、动画与物理的来源

| 项目 | 使用范围、版本与变动 | 许可与归属 |
| --- | --- | --- |
| [Yes Steve Model](https://github.com/YesSteveModel/YesSteveModel) | `3.0-snap2-forge+mc1.20.1`。使用模型解析器、媒体处理、Molang 编译、旧格式导入、MXC 写入与校验。公开版由 `desktop/runtime.mjs` 裁剪上游 JAR，处理范围见下文 | YS Group、TartaricAcid、TomatoPuddin、AryochiL 及贡献者。上游代码 Apache-2.0，内嵌组件另列 |
| [YesSteveModel-Native](https://github.com/YesSteveModel/YesSteveModel-Native) | Windows `ysm.dll` 取自上述 JAR 的 `META-INF/native/ysm.dll`，SHA-256 一致。容器、媒体与底层缓冲区接口来自这份构建。历史封装算法移植到 `vibeview-core/src/main/java/vibeview/core/v3/` 的 `V3Envelope.java`、`V3Hash.java` | Apache-2.0。见 `licenses/YesSteveModel-Native.txt`、Java 源码头和上游原生库声明 |
| [Yes Steve Model 物理模块](https://github.com/YesSteveModel/YesSteveModel/tree/9f11443f7262b5173316fcd84850b70ba7be7ff2) | `9f11443`。从物理配置解析、简单规格展开、绑定姿势、校验及编译代码生成 `ysm-jolt-physics.jar`。保留上游的物理参数展开、初值与运行时限值检查。用工具箱的动画求值结果替代游戏绑定，适配骨骼输入与 QuickBuffers 包名 | Apache-2.0，`licenses/YesSteveModel.txt`、`licenses/YesSteveModel-NOTICE.txt` 及物理 JAR 内 `META-INF/LICENSE-YesSteveModel.txt` 与 `META-INF/NOTICE.md` |
| [YesSteveModel-Native 物理模块](https://github.com/YesSteveModel/YesSteveModel-Native/tree/6d67a180ee4d8027008aa6f4202426449d8c6dda) | `6d67a18`。取物理模块、规格解码器及依赖补丁。改用独立 JNI 接口和异常边界，编入 `toolbox-physics.dll`，同一物理核心也编入 WebAssembly | Apache-2.0，`licenses/YesSteveModel-Native.txt` 与 `licenses/YesSteveModel-Native-NOTICE.txt` |
| [Jolt Physics 5.7.0](https://github.com/jrouwe/JoltPhysics/tree/cf16769bb0ede9c45d57d06068ff0689e9702f5c) | 刚体、碰撞与关节求解，采用上游物理模块锁定的补丁和编译选项 | MIT，`licenses/JoltPhysics.txt` |
| [TeaVM 0.17.1](https://github.com/konsoletyper/teavm/blob/0.17.1/LICENSE) | 将模型与物理编译器、Gson、QuickBuffers、JOML 等所需代码构建为独立浏览器模块。适配 QuickBuffers 字节访问、JOML 反射探测、数值转换和摘要计算 | Apache-2.0，依赖许可见下文及 [浏览器许可](physics/licenses/browser/) |
| [Emscripten 4.0.19](https://github.com/emscripten-core/emscripten/tree/4.0.19) | 编译物理求解器、模型封装、音频及其浏览器接口。模块中包含运行时和 C/C++ 库代码 | [Emscripten](physics/licenses/browser/Emscripten.txt)、[musl](physics/licenses/browser/musl.txt)、[libc++](physics/licenses/browser/libcxx.txt)、[libc++abi](physics/licenses/browser/libcxxabi.txt) |
| [yaLanTingLibs 0.6.1](https://github.com/alibaba/yalantinglibs/tree/8c1f2ea927a5a879046067a686599f825a370858) | 物理规格协议解码，套用上游补丁 | Apache-2.0 及上游 NOTICE，`licenses/yalantinglibs.txt`、`licenses/yalantinglibs-NOTICE.txt` |
| [mimalloc 3.6.0](https://github.com/microsoft/mimalloc/tree/v3.6.0) | 静态链接到物理库的内存分配器 | MIT，`licenses/mimalloc.txt` |

物理模块的两个提交只固定增量物理模块。原始 snap2 的主 JAR 与 `ysm.dll` 通过文件指纹识别。原生库的精确提交无法仅由 JAR 清单推出。

### 共用模型与音频模块

[格式模块](formats/build.mjs) 和 [音频模块](formats/audio/build.mjs) 固定依赖版本。下表的许可原文在 [formats/licenses/](formats/licenses/)，各端一并分发。编译生成的文件放在本地构建目录。

| 来源 | 使用范围 | 随包许可 |
| --- | --- | --- |
| [YesSteveModel-Native](https://github.com/YesSteveModel/YesSteveModel-Native/tree/d8bddc21b93975880e69f4407dcd791d0f55ae3a) | 取 v3 的 CityHash 变体、音频编解码和缓冲区实现，调整 Wasm 对齐、内存分配及 JavaScript 接口 | Apache-2.0，`YesSteveModel-Native.txt` |
| [CityHash](https://github.com/google/cityhash) | 上述原生库中的历史散列算法 | MIT，`CityHash.txt` |
| [Zstandard 1.5.7](https://github.com/facebook/zstd/tree/v1.5.7) | 模型数据块压缩和解压 | BSD-3-Clause，`Zstandard.txt` |
| [Abseil 20260817.0](https://github.com/abseil/abseil-cpp/tree/20260817.0) | 音频层状态和回调接口 | Apache-2.0，`Abseil.txt` |
| [libogg 1.3.6](https://github.com/xiph/ogg/tree/v1.3.6) 与 [libvorbis 1.3.7](https://github.com/xiph/vorbis/tree/v1.3.7) | 音频封装和 Vorbis 解码 | BSD，`libogg.txt`、`libvorbis.txt` |
| [libopus 1.6.1](https://github.com/xiph/opus/tree/v1.6.1) | Opus 编解码 | BSD 及附加声明，`libopus.txt`、`libopus-NOTICE.txt` |
| [SpeexDSP 1.2.1](https://github.com/xiph/speexdsp/tree/SpeexDSP-1.2.1) | 音频重采样 | BSD，`SpeexDSP.txt` |

[动画索引生成脚本](formats/index-animations.mjs) 从原模组 `assets/ysm/builtin-index.json` 选取校验所需的默认模型标识、动作名称、适用范围和摘要。结果见 [ysm-animations.json](vibeview-core/src/main/resources/ysm-animations.json)，沿用 Yes Steve Model 的来源及许可声明。索引不含曲线、模型文件或贴图。

### 公开包如何处置上游内容

- 原始 snap2 模组 JAR 的 SHA-256 为 `2e199bb92487acd217304613ce5841461c32dec52c9b8f71ed412adf22af277e`。内置模型分别由各自的 `ysm.json` 声明作者和授权，未按代码许可证一并纳入发行版。
- 公开副本移除 `assets/`、`data/`、`ysm.png`、`pack.mcmeta`、`META-INF/native/` 及 `META-INF/jarjar/`，包括全部内置模型和游戏专用的 [MixinExtras](https://github.com/LlamaLad7/MixinExtras) Forge 0.3.6 嵌套 JAR。保留原有类文件、许可证和来源声明，并增加 `META-INF/YSM-Toolbox-changes.txt`。Windows 原生库单独放入 `native/`。
- `vibeview-core` 中的 `net.minecraft.util.StringUtil` 是独立运行所需的空字符串检查适配。发行包不含 Minecraft 游戏客户端、用户测试模型或首页立绘。

| 公开包文件 | SHA-256 |
| --- | --- |
| `lib/ysm-3.0-snap2.jar` | `d76cadadcfbaf54f7dbc9b6d8c2d322393016d2cba4e59486b214e0101b66511` |
| `native/ysm.dll` | `47c4c89e2fe6bf484ef5c40bc8f246b4b46dece3bf8991b2afd8dab48594d711` |
| `lib/ysm-jolt-physics.jar` | `fd318ebec7ab77431d1872b8174f7403c3dcbe3ed97eb2170492ad3f2c8616b8` |
| `native/toolbox-physics.dll` | `f04e55afc2f8d280bb41be5e2e300c18fd0cece9f5f67345c13fa0ce3958a9d9` |

Node.js 打包工具用 fflate 重新压缩 `ysm-3.0-snap2.jar`，v0.1.9 桌面包中该文件的 SHA-256 为 `1502570a0d2332b424e94485c07320b57bed41639841b08e5a91fcc851201503`。解压后 3,926 个文件与上表版本逐项相同。`desktop/restore-dependencies.mjs` 接受这两个已验证的摘要。修改源码或重建物理库后，产物摘要可能不同。其余逐文件摘要可查包内 `SHA256SUMS.txt`。

## 2. 页面、窗口与 Java 运行时

| 项目 | 版本与用途 | 许可位置 |
| --- | --- | --- |
| [React、React DOM、Scheduler](https://github.com/facebook/react) | 19.3.1、19.3.1、0.28.0。界面与任务调度，Scheduler 由 React DOM 引入 | MIT，`licenses/react.txt`、`react-dom.txt`、`scheduler.txt` |
| [Three.js](https://github.com/mrdoob/three.js) | 0.180.0。WebGL 渲染、骨骼变换与 OrbitControls 相机控制 | MIT，`licenses/three.txt` |
| [fflate](https://github.com/101arrowz/fflate) | 0.8.4。ZIP 读写 | MIT，`licenses/fflate.txt` |
| [sevenz-rust](https://github.com/dyz1990/sevenz-rust) | 0.1.7。离线读取 7Z。构建时将 WASM 与绑定代码合为按需加载的模块，并为 WASM 添加内存上限 | Apache-2.0，`licenses/sevenz-rust.txt` |
| [Microsoft Edge WebView2](https://learn.microsoft.com/microsoft-edge/webview2/) | [SDK 1.0.2903.40](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40) 的 x64 或 ARM64 静态加载器编入 EXE。浏览器运行时由 Windows 环境提供 | 微软 SDK 条款，`licenses/WebView2-LICENSE.txt` 与 `WebView2-NOTICE.txt`。SDK 声明另列 Antlr3.Runtime 3.5.2-rc1、StringTemplate4 4.0.9-rc1 |
| [Azul Zulu](https://www.azul.com/downloads/) / [OpenJDK](https://openjdk.org/projects/jdk/17/) | Zulu 17.68+17-CA，JDK 17.0.20+8。由 jlink 生成 `runtime/`。本地服务使用其中的 HTTP Server、图像、压缩及标准库 | GPL-2.0 含 Classpath 例外及各组件条款。见 `runtime/legal/`、`licenses/JDK-DISCLAIMER` 和 `JDK-readme.txt`。后者含源码获取方式和构建编号 |

Java 模块的第三方清单可按 `runtime/legal/java.base`、`java.desktop`、`java.xml` 查阅。随包声明涵盖 AES、ASM、C-LIBUTL、CLDR、ICU、Public Suffix List、SipHash、Unicode、wepoll、zlib、Color Imaging、FreeType、GIFLIB、HarfBuzz、JPEG、Little CMS、libpng、Mesa 3D、BCEL、DOM、Java CUP、Xalan、Xerces。完整模块表见 `runtime/release`。

## 3. Java 直接依赖与传递依赖

以下 JAR 由 `vibeview-core/build.gradle` 解析并随包放入 `lib/`。组件版本按实际文件名与包内 POM 列出。Apache-2.0 公共文本见 `licenses/Apache-2.0.txt`，各 JAR 所附的具体版权、例外和 NOTICE 同时保留。

| 项目 | 版本 | 用途 | 许可 |
| --- | --- | --- | --- |
| [Gson](https://github.com/google/gson) | 2.10.1 | JSON 读写 | Apache-2.0 |
| [fastutil](https://github.com/vigna/fastutil) | 8.5.9 | 原始类型集合 | Apache-2.0 |
| [JOML](https://github.com/JOML-CI/JOML) | 1.10.5 | 矩阵、向量、四元数 | MIT |
| [Netty](https://github.com/netty/netty/tree/netty-4.1.82.Final) | 4.1.82.Final | 直接依赖 buffer，传递引入 common，处理字节缓冲区 | Apache-2.0，另见 `licenses/Netty-*.txt` |
| [Minecraft Forge FML Core](https://github.com/MinecraftForge/MinecraftForge) | 1.20.1-47.4.3 | 仅保留独立写入器需要的 fmlcore 类型，关闭该项传递依赖 | [LGPL 2.1 及项目附注](https://github.com/MinecraftForge/MinecraftForge/blob/1.20.x/LICENSE.txt)，`licenses/MinecraftForge.txt` |
| [NightConfig Core](https://github.com/TheElectronWill/Night-Config/tree/v3.6.4) | 3.6.4 | Forge 配置类型 | [LGPL 3.0](https://github.com/TheElectronWill/Night-Config/blob/v3.6.4/LICENSE)，`licenses/NightConfig-LGPL-3.0.txt`、`GPL-3.0.txt` |
| [Guava](https://github.com/google/guava) | 31.1-jre | 集合、缓存和工具类 | Apache-2.0 |
| [Apache Commons IO](https://commons.apache.org/proper/commons-io/) | 2.11.0 | I/O 工具 | Apache-2.0 |
| [Apache Maven Artifact](https://maven.apache.org/ref/3.8.5/maven-artifact/) | 3.8.5 | 版本号和制品类型 | Apache-2.0 |
| [SLF4J API](https://www.slf4j.org/license.html) | 2.0.1 | 日志接口 | MIT，`licenses/SLF4J.txt` |
| [Java Native Access](https://github.com/java-native-access/jna/tree/5.12.1) | 5.12.1 | 原生接口支持 | Apache-2.0 或 LGPL-2.1-or-later。JNA 的声明见 `META-INF/LICENSE` |
| [LWJGL](https://github.com/LWJGL/lwjgl3/tree/3.3.1) | 3.3.1 | 核心库及 Windows natives，提供底层内存操作 | [BSD-3-Clause](https://github.com/LWJGL/lwjgl3/blob/3.3.1/LICENSE.md)，`licenses/LWJGL.txt` |
| [Apache Log4j](https://logging.apache.org/log4j/2.x/) | 2.19.0 | API 与 Core 日志组件 | Apache-2.0 |

FML Core 与 NightConfig 作为独立 JAR 使用。对应源码可从 [Forge Maven 的 FML Core 源码包](https://maven.minecraftforge.net/net/minecraftforge/fmlcore/1.20.1-47.4.3/fmlcore-1.20.1-47.4.3-sources.jar) 和 [Maven Central 的 NightConfig Core 源码包](https://repo.maven.apache.org/maven2/com/electronwill/night-config/core/3.6.4/core-3.6.4-sources.jar) 获取。保留原始安装目录后，可在副本中替换为接口兼容的库进行验证。

| 传递或嵌入组件 | 版本、引入方式与许可 |
| --- | --- |
| [Guava 的辅助组件](https://github.com/google/guava) | failureaccess 1.0.1 和 listenablefuture 9999.0-empty-to-avoid-conflict-with-guava。后者是用于依赖消歧的空包。Apache-2.0 |
| [FindBugs JSR305](https://findbugs.sourceforge.net/)、[Checker Framework](https://checkerframework.org/)、[Error Prone](https://github.com/google/error-prone)、[J2ObjC](https://github.com/google/j2objc) | Guava 引入 jsr305 3.0.2、checker-qual 3.12.0、error_prone_annotations 2.11.0、j2objc-annotations 1.3。checker-qual 为 MIT，其余按制品声明为 Apache-2.0 |
| [Apache Commons Lang](https://commons.apache.org/proper/commons-lang/)、[Plexus Utils](https://github.com/codehaus-plexus/plexus-utils) | Maven Artifact 引入 commons-lang3 3.8.1 与 plexus-utils 3.3.0。Apache-2.0，详见各包 NOTICE |
| [JCTools](https://github.com/JCTools/JCTools/tree/v3.1.0) | Netty Common 内嵌 jctools-core 3.1.0。Apache-2.0，`licenses/JCTools.txt`。Netty 项目级声明亦列出 JSR-166、SLF4J、Apache Harmony 等来源，部分适用于其他模块 |
| [libffi](https://github.com/libffi/libffi) | JNA 与 LWJGL 的原生调用支持。MIT 风格，见 `licenses/JNA-libffi.txt` 和 `licenses/libffi.txt` |

## 4. 上游 YSM 内嵌的组件

以下组件由上游纳入代码或随附许可。表中 `licenses/名称` 在本节均指 **`lib/ysm-3.0-snap2.jar` 内部**的路径。以 `NOTICE.md`、`META-INF/LICENSE`、`META-INF/semaweave/build-receipt.properties` 和 `META-INF/janino-fork.properties` 为依据，缺少精确版本的快照按实际来源登记。

| 项目 | 用途与记录 | 许可或声明 |
| --- | --- | --- |
| [Concentus](https://github.com/lostromb/concentus)、[VorbisJava / Gagravarr](https://github.com/Gagravarr/VorbisJava) | 音频编解码与容器 | BSD 风格、Apache-2.0，分别见 `licenses/concentus`、`licenses/vorbis-java-core` |
| [GeckoLib](https://github.com/bernie-g/geckolib)、[McLib](https://github.com/mchorse/mclib)、[Mocha](https://github.com/unnamed/mocha) | 上游的模型、动画与 Molang 代码，含修改 | MIT，`licenses/geckolib`、`licenses/mclib`、`licenses/molang` |
| [QuickBuffers](https://github.com/HebiRobotics/QuickBuffers) | 上游定制 runtime，重定位到 `com.elfmcys.quickbuf`。配套生成器 1.4.1-ysm | Apache-2.0，`licenses/quickbuffers` |
| [Semaweave](https://github.com/YesSteveModel/YesSteveModel/tree/9f11443f7262b5173316fcd84850b70ba7be7ff2/libs) | 表达式引擎，构建收据指向 `e959a9cda2a5e610d6c54fd40b98ecb244a4fd30`，制品 ABI 0.1.0 | 随 snap2 嵌入。该 JAR 内未找到 Semaweave 的独立许可证标识 |
| [Janino 与 commons-compiler](https://github.com/janino-compiler/janino) | 表达式代码生成。定制 Janino 上游基线 `bc44da6fc90340221de28a68d2a71603358e5104` | BSD 风格，见 `META-INF/LICENSE` |
| [JetBrains Java Annotations](https://github.com/JetBrains/java-annotations) | `org.jetbrains.annotations` 和 `org.intellij.lang.annotations` 类型标注 | Apache-2.0，公开包另附 `licenses/JetBrains-annotations.txt` |

### 原生库内的算法与媒体组件

下表按 snap2 随附的第三方声明归类。它反映随原生实现一同声明的项目，不能证明某个函数必然在该 Windows 构建中执行。可交叉查看 [YesSteveModel-Native 的组件索引](https://github.com/YesSteveModel/YesSteveModel-Native/blob/dev/THIRD_PARTY_LICENSES.md)。该索引会跟随分支更新，应以所用 JAR 内的原文为准。

| 功能 | 项目与许可证 |
| --- | --- |
| 旧格式兼容 | [CityHash](https://github.com/google/cityhash) 的 YSM 历史改版，MIT，见 `licenses/cityhash`。另有 [ChaCha / HChaCha 参考实现](https://github.com/floodyberry/chacha-opt)，公有领域或 MIT，见 `licenses/legacy-chacha` |
| 通用基础 | [Abseil](https://github.com/abseil/abseil-cpp)、[cpu_features](https://github.com/google/cpu_features)、[FlatBuffers](https://github.com/google/flatbuffers)、[yaLanTingLibs](https://github.com/alibaba/yalantinglibs) 均为 Apache-2.0。[cglm](https://github.com/recp/cglm)、[magic_enum](https://github.com/Neargye/magic_enum)、[mimalloc](https://github.com/microsoft/mimalloc)、[optional_ref](https://github.com/gharveymn/optional_ref)、[Proxy](https://github.com/ngcpp/proxy) 均为 MIT。上游 `CStringView` 另注明 [STX](https://github.com/lamarrr/STX)，MIT |
| 队列与文本 | [ConcurrentQueue](https://github.com/cameron314/concurrentqueue)，简化 BSD 及文件所列例外。[pystring](https://github.com/imageworks/pystring)，BSD-3-Clause |
| 摘要与加密 | [BLAKE3](https://github.com/BLAKE3-team/BLAKE3)，CC0-1.0、Apache-2.0 或附 LLVM 例外的 Apache-2.0。[Crypto++](https://github.com/weidai11/cryptopp)，含公有领域代码及 Boost、BSD 等声明，详见 `licenses/cryptopp` |
| 容器与压缩 | [LZMA SDK](https://www.7-zip.org/sdk.html) 25.01，公有领域。[minizip-ng](https://github.com/zlib-ng/minizip-ng)、[zlib-ng](https://github.com/zlib-ng/zlib-ng)，Zlib。[Zstandard](https://github.com/facebook/zstd)，随附 BSD 声明 |
| 图片与像素 | [libavif](https://github.com/AOMediaCodec/libavif)、[libspng](https://github.com/randy408/libspng)、[dav1d](https://github.com/videolan/dav1d)，BSD-2-Clause。[libwebp](https://github.com/webmproject/libwebp)、[libyuv](https://chromium.googlesource.com/libyuv/libyuv/)，BSD-3-Clause。[SVT-AV1](https://gitlab.com/AOMediaCodec/SVT-AV1)，BSD-3-Clause-Clear。[libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo)，IJG 与 BSD 条款 |
| 音频 | [Opus](https://github.com/xiph/opus)，BSD-3-Clause。见 `licenses/opus` |

This software is based in part on the work of the Independent JPEG Group.

## 5. 构建、测试及发行工具

| 工具 | 版本、用途和来源 |
| --- | --- |
| [Gradle](https://gradle.org/) | Wrapper 8.12，Apache-2.0。Java 17 编译、测试、依赖解析与 `installDist`。依赖仓库为 Maven Central 与 Forge Maven |
| [Node.js](https://nodejs.org/) 与 [npm](https://github.com/npm/cli) | 运行构建和 Node 测试。部分脚本使用原生 TypeScript 类型擦除，建议 Node.js 22.18 或更新版本。Node.js 为 MIT 及其第三方条款，npm CLI 为 Artistic-2.0 |
| [TypeScript](https://github.com/microsoft/TypeScript)、[Vite](https://github.com/vitejs/vite) | TypeScript 5.9.3，Apache-2.0。Vite 7.3.8，MIT。前端类型检查、开发服务器与静态资源生成 |
| [Protocol Buffers](https://github.com/protocolbuffers/protobuf)、[QuickBuffers](https://github.com/HebiRobotics/QuickBuffers) | protoc 3.21.12，BSD-3-Clause。上游定制 protoc-gen-quickbuf 1.4.1-ysm，Apache-2.0。根据两份上游协议生成 Java 物理消息 |
| [CMake](https://cmake.org/)、[Ninja](https://ninja-build.org/)、[Conan](https://conan.io/) | CMake 为 BSD-3-Clause，Ninja 为 Apache-2.0，Conan 为 MIT。编译物理模块时可复用 Conan 中的 mimalloc。主 `ysm.dll` 直接取自已发布的模组 |
| [Visual Studio C++](https://visualstudio.microsoft.com/)、[Windows SDK](https://developer.microsoft.com/windows/downloads/windows-sdk/) | 微软工具链和 SDK 条款。使用 MSVC、Windows 资源编译器、链接器、C++/WinRT、系统图形和窗口接口 |
| [Git](https://git-scm.com/)、[curl](https://curl.se/)、tar | Git 为 GPL-2.0。curl 使用 curl license。tar 由系统提供。用于归档上游、准备依赖、打包及检查摘要 |
| [Playwright](https://github.com/microsoft/playwright) 与 [Microsoft Edge](https://www.microsoft.com/edge) | 回归环境使用 playwright-core 1.65.2，Apache-2.0。Edge 由测试机提供，用于 WebGL、布局和多点触控模拟 |
| [NSIS 3.13](https://nsis.sourceforge.io/) | Windows 安装向导和卸载器。官方[便携工具包](https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip) 的 SHA-256 为 `ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8`。分组件使用 zlib/libpng、bzip2 及 CPL 1.0 等条款，见 `licenses/NSIS.txt` |

### 仅由前端工具和类型声明引入的包

完整依赖树、各平台可选二进制包和完整性校验记录在 `vibeview-web/package-lock.json`。下列依赖版本与 v0.2.2 的锁文件一致。相同版本的 esbuild 和 Rollup 平台包归入对应项目。

| 分组 | 锁定版本 |
| --- | --- |
| [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) 与相关类型 | `@types/estree` 1.0.11、`@types/react` 19.3.3、`@types/react-dom` 19.3.0、`@types/stats.js` 0.17.4、`@types/three` 0.180.0、`@types/webxr` 0.5.24、[csstype](https://github.com/frenic/csstype) 3.2.4，MIT。[WebGPU Types](https://github.com/gpuweb/types) 0.1.74，BSD-3-Clause |
| Three.js 的类型依赖 | [Rapier](https://github.com/dimforge/rapier.js) `@dimforge/rapier3d-compat` 0.12.0，Apache-2.0。[Tween.js](https://github.com/tweenjs/tween.js) 23.1.3、[meshoptimizer](https://github.com/zeux/meshoptimizer) 0.22.0，MIT。实际物理求解器为 Jolt |
| 代码、样式及源映射 | [esbuild](https://github.com/evanw/esbuild) 0.28.2、[Rollup](https://github.com/rollup/rollup) 4.70.2、[PostCSS](https://github.com/postcss/postcss) 8.5.34、[Nano ID](https://github.com/ai/nanoid) 3.3.20，MIT。[picocolors](https://github.com/alexeyraspopov/picocolors) 1.1.1，ISC。[source-map-js](https://github.com/7rulnik/source-map-js) 1.3.0，BSD-3-Clause |
| 文件匹配和监视 | [fdir](https://github.com/thecodrr/fdir) 6.5.0、[picomatch](https://github.com/micromatch/picomatch) 4.0.7、[tinyglobby](https://github.com/SuperchupuDev/tinyglobby) 0.2.17、[fsevents](https://github.com/fsevents/fsevents) 2.3.3，MIT。fsevents 为 macOS 可选依赖 |

## 6. 对照项目与使用边界

- [OpenYSM / YSMParser 的 v3 写入器](https://github.com/OpenYSM/YSMParser/tree/1b84f01c48f2ed9ae53cd64fb0f85a0f663ca4e9/YSMParser/writers/v3) 使用 MIT 许可。本项目对照其容器结构、资源摘要和版本字段，发行版使用自有 Java 写入器，无需该项目二进制文件。
- [Yes Steve Model](https://github.com/YesSteveModel/YesSteveModel) 的选模动画、控制器、Molang 和渲染逻辑也用于行为对照。工具箱根据独立预览环境实现相应交互。游戏、模组、模型和素材的名称与权利归各自权利人所有。
- 发行版使用自行绘制的页面图标和几何背景。首页支持用户自行提供立绘。个人模型、贴图、音频、立绘和测试录屏的使用范围由各自作者的授权决定。
