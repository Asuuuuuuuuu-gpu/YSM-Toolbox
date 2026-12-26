# 共享模型格式模块

网页、Windows 和 Android 使用 [同一组读写器](../vibeview-web/src/packed/)。本目录负责生成依赖上游二进制算法、模型编译器和音频库的模块。文件选择、授权与保存由各平台处理。

## 从源码构建

以下命令在仓库根目录运行。Windows x64 构建机需要 Node.js 22.18 及以上、JDK 17 x64、Git、tar、curl、Python、CMake 和 Ninja。启用 [Emscripten SDK](https://github.com/emscripten-core/emsdk) 4.0.19，并把 `JAVA_HOME` 指向 JDK 根目录。首次准备需要联网。

```powershell
node .\desktop\restore-dependencies.mjs --package $package
npm.cmd --prefix vibeview-web ci
node .\tools\build-shared.mjs
npm.cmd --prefix vibeview-web test
npm.cmd --prefix vibeview-web run build:pages
```

`$package` 指向解压后含相同物理模块的 Windows x64 发行包根目录。只有旧版包时用 `--base-only` 恢复基础库，另按[物理模块说明](../physics/README.md)重建物理库，详见[恢复运行库](../TECHNICAL.md#21-准备开发环境)。仅在首次还原时运行第一条。没有设置 `EMSDK` 时，给共享构建脚本传入 `--emscripten` 和包含 `emcmake.py` 的目录。依赖已缓存后可用 `--offline`。

[构建入口](../tools/build-shared.mjs) 先核对内置动作索引，再生成以下模块。中间产物保留在本机，前端打包时由 Vite 生成带摘要的脚本。

| 输出 | 来源 | 用途 |
| --- | --- | --- |
| `physics/build/browser/compiler.mjs` 和 `solver.mjs` | [物理模块](../physics/README.md) | 校验物理配置、编译绑定姿势、执行 Jolt 步进 |
| `formats/build/codec.mjs` | [codec.cpp](codec.cpp)、上游哈希实现、Zstandard | v3 容器读写及 MXC 所需的压缩、解压 |
| `formats/build/sound.mjs` | [音频适配](audio/)、Opus、Vorbis、Ogg、SpeexDSP、Abseil | 编译和读取音频资源 |
| `formats/build/programs.mjs` | [Java 适配](compiler/)、TeaVM、上游模型类库 | 编译几何、动作和控制器，转换脚本指令 |

构建脚本按指定提交读取上游。已有同级 Git 仓库时直接归档所需文件，缺少提交时单独下载到 `native-cache/git`。运行应用时无需上游源码或编译工具链。依赖版本和许可证见[第三方项目清单](../THIRD_PARTY.md)。

## 数据路径

1. [unpack.ts](../vibeview-web/src/unpack.ts) 和 [unpackWorker.ts](../vibeview-web/src/unpackWorker.ts) 分派解包、兼容性检查与编译任务。源文件和旧版清单走同一个源模型入口，YSM v1/v2 先还原文件集合。封装模型只提供预览。
2. [portable.ts](../vibeview-web/src/packed/portable.ts) 将 v3 和 MXC 转成预览数据。[v3Records.ts](../vibeview-web/src/packed/v3Records.ts) 处理历史布局，[container.ts](../vibeview-web/src/packed/container.ts) 处理 MXC 容器、分块和摘要。超过限制或校验失败时立即终止。
3. [inspect.ts](../vibeview-web/src/packed/inspect.ts) 分别计算两种编译格式的限制。确认值绑定源文件内容、格式和差异项。源内容有变化时会重新要求确认。写入过程使用独立副本。
4. [v3Writer.ts](../vibeview-web/src/packed/v3Writer.ts) 回读并核对完整载荷摘要。[mxcWriter.ts](../vibeview-web/src/packed/mxcWriter.ts) 核对标识、清单及各目标的模型数据。Windows 额外调用 [Java 服务](../vibeview-core/README.md) 独立回读。

YSM v3 的内部格式号、行为级别与外层版本独立，详见 [v3 格式对照](../vibeview-core/V3-对照.md)。MXC 的来源版本缺省为 3.0.0。贴图和声音可使用不同的容器编码。验证兼容性时应比较解码后的资源、目标、动作、控制器、物理数据和实际播放结果。不同编译器产生的文件没有逐字节一致的要求。

## 验证

- [合成模型测试](../vibeview-web/test/packed.test.mjs) 覆盖格式版本、成品回读与过期确认值。请先生成共享模块，再运行完整测试。
- [独立站点检查](../vibeview-web/tools/check-standalone.mjs) 验证静态网页和 Android 页面中的保存、重开、游戏和物理模式。Android 系统选择器、签名升级及设备内存需要真机复核。
- [音频联调](../vibeview-web/tools/check-audio-browser.mjs) 使用生成的模型和本机音频测试素材，对照共享编译器与 Java 服务的输出，检查播放、暂停、进度跳转和标签切换。
- [多平台打包](../desktop/build-matrix.mjs) 比较两条 Worker 入口和上表五个共享模块的 SHA-256。出现缺失、重复或不匹配时中止打包。
