# YSM 3.0 物理模块

开发时先按[技术说明](../TECHNICAL.md)从同版发行包恢复依赖。日常运行使用工程内的 `vibeview-core/libs/ysm-jolt-physics.jar` 和 `vibeview-core/native/toolbox-physics.dll`。只需启动 [YSM工具箱](../README.md)。以下命令用于开发、复测和升级，均从 `YSM-Tools` 目录运行。

## 构建共用物理模块

网页、Windows 与 Android 共用 `PhysicsCompiler` 和 [session.h](session.h)。TeaVM 将 Java 配置解析、校验与绑定姿势编译成 JavaScript。Emscripten 把上游求解器与规格解码器编译为 WebAssembly。独立的 `physicsWorker-*.js` 按需加载编译器和求解器，WebAssembly 随模块分发，计算在设备端完成。

按[共享模块说明](../formats/README.md)恢复运行库和前端依赖，再激活 [Emscripten SDK](https://github.com/emscripten-core/emsdk) 4.0.19，使用 JDK 17、Python、CMake 和 Ninja。首次运行 Gradle 需要获取 TeaVM 0.17.1，之后可以给 `build-browser.mjs` 加 `--offline`。未设置 `EMSDK` 时可用 `--emscripten` 指定包含 `emcmake.py` 的目录。

```powershell
node tools/build-shared.mjs

npm.cmd --prefix vibeview-web run build:pages
```

生成的 `physics/build/browser/compiler.mjs` 和 `solver.mjs` 不进入源码库。单独调试物理可以依次运行 `node physics/prepare.mjs` 和 `node physics/build-browser.mjs`。两个模块都缺失时 Windows 开发构建可以使用本机服务。只缺一个时 Vite 会报错。跨端打包要求桌面、安卓和网页的物理 Worker 与共享模块摘要一致。

[compiler](compiler/) 中的两个小型兼容类仅用于 TeaVM 编译。它们让 QuickBuffers 直接读取字节数组，并固定 JOML 的 FMA 探测结果。求解器保留上游物理补丁，WebAssembly 使用对应提交原版 Jolt 内存分配器，Windows 原生模块继续使用 mimalloc。两种适配层均由 [session.h](session.h) 执行步进、越界检查、瞬移复位和调试快照。

## 回归验证

使用 JDK 17、Node.js 22.18 或更高版本和 Windows x64。浏览器用例需要 Edge，以及项目或 `.build-tools/browser` 中的 `playwright-core`。如果 Edge 位于其他目录，设置 `EDGE_PATH`。样例自行放在本机，测试不会修改 ZIP。

```powershell
$env:JAVA_HOME = 'C:\Program Files\Zulu\zulu-17'
$sample = Join-Path $env:USERPROFILE 'Downloads\homewool_phys.zip'
.\vibeview-core\gradlew.bat -p vibeview-core check installDist "-PphysicsSample=$sample"
npm.cmd --prefix vibeview-web test
npm.cmd --prefix vibeview-web run build
node physics/test-browser.cjs "$sample"
node physics/test-browser.cjs "$sample" vibeview-web/dist-pages
# 可选。每次在 physics/build 中生成独立的逐帧 CSV
$trace = Join-Path $PWD "physics\build\jolt-$(Get-Date -Format yyyyMMdd-HHmmss).csv"
.\vibeview-core\gradlew.bat -p vibeview-core checkJolt "-PphysicsSample=$sample" "-PphysicsTrace=$trace"
node physics/test-portable.mjs "$sample" "$trace"
```

- `checkJolt` 检查三轴平移、长距离复位、缩放、显隐、碰撞、距离约束、不同会话的独立性和异常恢复。传入 `-PphysicsSample` 后，使用真实 ZIP 对比 JSON 与编译态的物理规格，再按同一条轨迹运行 30、60、120 FPS 及调试快照重放。详细口径和数据见[物理轨迹验证](VALIDATION.md)。
- 浏览器用例需要先构建共用物理模块。它校验拖动、调试线框、暂停和线程释放，且不能发起本机物理请求。源 ZIP 会额外测试错误骨骼提示，Windows 完整版还会导出并重新导入 v1/v2。可直接传入只读的 v1/v2 或桌面 MXC，跳过导出。截图保存到 `exports/界面预览/羊毛物理.png`。
- `checkJolt` 的字段级测试与实际 MXC 容器往返分开执行。容器验证见 [MXC 物理导出](MXC.md)。

## 从固定上游版本重建

准备脚本按指定提交归档 [YesSteveModel](https://github.com/YesSteveModel/YesSteveModel) 和 [YesSteveModel-Native](https://github.com/YesSteveModel/YesSteveModel-Native)。它优先读取同级工作区中的 Git 对象，缺少对应提交时下载到 `native-cache/git`。需要 Git、tar、curl、Node.js、JDK 17、CMake 和 Ninja。编译原生 DLL 另需带 x64 C++ 工具链的 Visual Studio。首次准备依赖需要联网。

| 来源 | 版本 | 用途 |
| --- | --- | --- |
| YesSteveModel | `9f11443f7262b5173316fcd84850b70ba7be7ff2` | PhysicsRawParser、PhysicsSimpleExpander、PhysicsBindPose、定义校验、PhysicsSpecCompiler、PhysicsParameterPlan 和物理协议 |
| YesSteveModel-Native | `6d67a180ee4d8027008aa6f4202426449d8c6dda` | modules/physics、编译规格解码和依赖补丁 |
| JoltPhysics | 5.7.0 | 使用上游补丁和构建选项 |
| yalantinglibs | 0.6.1 | 上游 C++ 协议解码依赖 |
| mimalloc | 3.6.0 | 优先使用已有 Conan 静态库，无缓存时从源码构建 |
| protoc / Quickbuf | 3.21.12 / 1.4.1-ysm | 生成与现有 YSM 运行时兼容的 Java 消息类型 |

关闭正在使用 DLL 的本地服务后运行以下命令。

```powershell
node .\physics\prepare.mjs
.\physics\build-native.cmd
.\vibeview-core\gradlew.bat -p vibeview-core check installDist
```

`node physics/prepare.mjs` 验证依赖提交、补丁合并结果和 protoc 校验和。可用 `--offline --check` 离线重建并逐项对照物理 JAR 和许可证，保留原有文件。临时编译目录位于 `.build-tools/physics`，C++ 构建输入保存在 `native-cache/upstream-physics` 和 `native-cache/JoltPhysics-main`。这两个目录与旧分支缓存隔离。Jolt 组合补丁 SHA-256 为 `5019a9f42ec7af9991312f8d8da1d125fbb61796e74494dd0dd79b21e585af70`。工具箱独立 Windows 构建沿用 mimalloc 3.6.0，上游整套 Conan 工程改用 3.7.2。WebAssembly 继续使用对应版本 Jolt 自带的分配器。适配层把游戏的 GeoBone 输入替换为相同顺序的绑定姿势骨骼，移除游戏端资源创建入口，复用现有 Quickbuf 包名。`CMakeLists.txt` 对上游规格解码器替换异常返回方式，JNI 在边界捕获错误。第三方许可保存在 [licenses](licenses/)。

## 数据流与诊断

1. 从源清单或 MXC `ModelData` 第 4 号字段取得物理配置。使用主几何的绝对枢轴和绑定旋转编译规格，按上游前序建立动态骨骼映射。
2. 视口先采样动画，向本机 `/api/physics/step/` 会话提交小端浮点帧。头部为时间步长（秒）、根位置 XYZ 和调试开关，每根骨骼沿用上游 14 个浮点数的布局。存在表达式时在帧尾按声明顺序追加每个物理源的一个求值结果。后端使用上游参数计划展开、换算和校验，向求解器分别传递初始参数与逐帧参数。拖动时根旋转恒为单位四元数。
3. 每根动态骨骼返回 3 个局部平移分量和 4 个旋转四元数分量。前端在当前动画姿势上合成，下一帧重新采样动画，避免将物理增量反复累加。首次采样、显式重置、时间间隔达到 0.25 秒、相邻帧位移达到 16 格或从无效输入恢复时，按当前动画姿势零速复位。前端暂停时复用上帧结果，重置时主动发送零时间步。
4. 线框使用模型局部坐标下的形状、尺寸与刚体姿态，不参与取景边界计算。切换模式和销毁视口时关闭会话。服务最多保留 8 个物理世界，每 30 秒清理闲置超过 120 秒的会话。打开响应发送失败或求解发生不可恢复错误时，服务回收对应世界。
5. 负缩放、越界缩放、Mode 1 非等比缩放或非有限输入会返回带 `X-YSM-Physics-Recoverable: 1` 的 HTTP 422。前端在当前帧显示纯动画，下一有效帧自动复位。零缩放仅停用对应分支，其他分支保持运行。
