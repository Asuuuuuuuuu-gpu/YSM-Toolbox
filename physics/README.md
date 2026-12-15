# YSM 3.0 物理模块

开发时先按[技术说明](../TECHNICAL.md)从同版发行包恢复依赖。日常运行使用工程内的 `vibeview-core/libs/ysm-jolt-physics.jar` 和 `vibeview-core/native/toolbox-physics.dll`。只需启动 [YSM工具箱](../README.md)。以下命令用于开发、复测和升级，均从 `VibeView` 目录运行。

## 回归验证

使用 JDK 17、Node.js 22.18 或更高版本和 Windows x64。浏览器用例需要 Edge，以及项目或 `.build-tools/browser` 中的 `playwright-core`。如果 Edge 位于其他目录，设置 `EDGE_PATH`。样例自行放在本机，测试不会修改 ZIP。

```powershell
$env:JAVA_HOME = 'C:\Program Files\Zulu\zulu-17'
$sample = Join-Path $env:USERPROFILE 'Downloads\homewool_phys.zip'
.\vibeview-core\gradlew.bat -p vibeview-core check installDist "-PphysicsSample=$sample"
npm.cmd --prefix vibeview-web test
npm.cmd --prefix vibeview-web run build
node physics/test-browser.cjs "$sample"
# 可选。每次在 physics/build 中生成独立的逐帧 CSV
$trace = Join-Path $PWD "physics\build\jolt-$(Get-Date -Format yyyyMMdd-HHmmss).csv"
.\vibeview-core\gradlew.bat -p vibeview-core checkJolt "-PphysicsSample=$sample" "-PphysicsTrace=$trace"
```

- `checkJolt` 检查三轴平移、长距离复位、缩放、显隐、碰撞、距离约束、不同会话的独立性和异常恢复。传入 `-PphysicsSample` 后，使用真实 ZIP 对比 JSON 与编译态的物理规格，再按同一条轨迹运行 30、60、120 FPS 及调试快照重放。详细口径和数据见[物理轨迹验证](VALIDATION.md)。
- 浏览器测试使用独立的随机端口，校验实际拖动、调试线框、会话释放、暂停、导出警告和 v1/v2 重新导入。最后故意传入一个缺失的根骨骼，预期该次请求返回 422，仍能回到阅览模式。截图保存到 `exports/界面预览/羊毛物理.png`。
- `checkJolt` 的字段级测试与实际 MXC 容器往返分开执行。容器验证见 [MXC 物理导出](MXC.md)。

## 从固定上游版本重建

在 `VibeView` 同级目录放置 [YesSteveModel](https://github.com/YesSteveModel/YesSteveModel) 和 [YesSteveModel-Native](https://github.com/YesSteveModel/YesSteveModel-Native) 两个仓库，确保本地拥有下表的提交。可用 `git fetch origin experimental/jolt` 获取分支。准备脚本按提交归档源码，不切换上游工作区。需要 Git、tar、curl、Node.js、JDK 17、带 x64 C++ 工具链的 Visual Studio、CMake 和 Ninja。首次准备依赖需要联网。

| 来源 | 版本 | 用途 |
| --- | --- | --- |
| YesSteveModel | `967b8cd089b8c5e9b80975d2995fb9b3903f5d57` | PhysicsRawParser、PhysicsSimpleExpander、PhysicsBindPose、定义校验、PhysicsSpecCompiler 和物理协议 |
| YesSteveModel-Native | `f8947a263be820384f9520fc3bdebb7190b90af6` | modules/physics、编译规格解码和依赖补丁 |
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

`node physics/prepare.mjs` 验证依赖提交、补丁合并结果和 protoc 校验和。可用 `--offline --check` 离线重建并逐项对照物理 JAR 和许可证，保留原有文件。临时编译目录位于 `.build-tools/physics`，C++ 构建输入保存在 `native-cache`。适配层把游戏的 GeoBone 输入替换为相同顺序的绑定姿势骨骼，移除游戏端资源创建入口，复用现有 Quickbuf 包名。`CMakeLists.txt` 对上游规格解码器替换异常返回方式，JNI 在边界捕获错误。第三方许可保存在 [licenses](licenses/)。

## 数据流与诊断

1. 从源清单或 MXC `ModelData` 第 4 号字段取得物理配置。使用主几何的绝对枢轴和绑定旋转编译规格，按上游前序建立动态骨骼映射。
2. 视口先采样动画，向本机 `/api/physics/step/` 会话提交小端浮点帧。头部为时间步长（秒）、根位置 XYZ 和调试开关，每根骨骼沿用上游 14 个浮点数的布局。拖动时根旋转恒为单位四元数。
3. 每根动态骨骼返回 3 个局部平移分量和 4 个旋转四元数分量。前端在当前动画姿势上合成，下一帧重新采样动画，避免将物理增量反复累加。首次采样、显式重置、时间间隔达到 0.25 秒、相邻帧位移达到 16 格或从无效输入恢复时，按当前动画姿势零速复位。前端暂停时复用上帧结果，重置时主动发送零时间步。
4. 线框使用模型局部坐标下的形状、尺寸与刚体姿态，不参与取景边界计算。切换模式和销毁视口时关闭会话。服务最多保留 8 个物理世界，每 30 秒清理闲置超过 120 秒的会话。打开响应发送失败或求解发生不可恢复错误时，服务回收对应世界。
5. 负缩放、越界缩放、Mode 1 非等比缩放或非有限输入会返回带 `X-YSM-Physics-Recoverable: 1` 的 HTTP 422。前端在当前帧显示纯动画，下一有效帧自动复位。零缩放仅停用对应分支，其他分支保持运行。
