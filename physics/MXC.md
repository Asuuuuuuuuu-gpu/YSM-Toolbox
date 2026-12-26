# MXC 物理导出与复验

从文件夹或单模型 ZIP 导出 MXC 时，工具箱读取 `ysm.json` 的 `files.player.physics`，把配置编译为玩家模型的 `ModelData.physics`。该字段采用 [Java 主线 9f11443](https://github.com/YesSteveModel/YesSteveModel/blob/9f11443f7262b5173316fcd84850b70ba7be7ff2/src/main/proto/asset/model/data/physics.proto) 的定义。包含刚体和约束的启用标志、附加惯量、限位参考姿势、各参数源的 Molang 程序和目标。只在模型副本上操作，调试中的变量、拖动位置和模拟速度不会写入结果。

- 有物理配置时，引用文件须存在，物理链和碰撞体须能绑定到 `player/main`。引用失效或上游校验失败时，导出会返回错误。物理源文件和展开后的定义各自限制为 10 MiB。
- 没有物理声明的源模型仍走原编译流程。旧的 MXC 如果没有写入物理定义，需要用原文件夹或 ZIP 重新导出。
- 作者已声明的模型标识保持原值。自动生成标识时，物理文件路径及内容都参与上游规范哈希。
- 运行游戏的模组版本需要支持 YSM 3.0 的 Jolt 物理。对照结果覆盖独立解析器和原生求解器，游戏客户端运行结果仍待实际检查。

## 导出过程

三个正式客户端通过 [mxcWriter.ts](../vibeview-web/src/packed/mxcWriter.ts) 和共享的 TeaVM 编译器写入玩家物理，并单独保留实验分支的特效字段。两类数据可共存。YSM v3 导出须确认舍弃物理和特效。YSM v1/v2 保留原始源文件，旧模组是否读取新字段取决于其自身支持程度。

桌面本机服务还有一条针对 snap2 的物理导出与回读验证路径。下文说明这条路径。

[PhysicsMxcCompiler](../vibeview-core/src/main/java/com/elfmcys/ysm/format/parser/PhysicsMxcCompiler.java) 与 snap2 使用同一份 `RawModelSource`。它先按 `physics` 角色登记物理文件，交给上游 `RawModelAssembler` 按角色及可移植路径排序计算标识。源文件只在该次编译的私有工作目录内读取。

随后用原生编译的主几何构造 `PhysicsBindPose`，由 `PhysicsRawParser` 展开简化链并验证，得到 `PhysicsModel`。采用 Quickbuf 的 `writeMessage(4, physics)` 编码在玩家模型数据中。其他目标、贴图、音频等复用经过校验的原始分块。上游 `ModelFileWriter` 重算资源和容器校验，`ModelExporter` 保留作者预览或加入工具箱生成的预览。

[ModelExport](../vibeview-core/src/main/java/vibeview/core/ModelExport.java) 在返回结果前重新验证容器和模型标识，解码每个目标，对照玩家物理定义的原始字节。[PhysicsSource](../vibeview-core/src/main/java/vibeview/core/PhysicsSource.java) 负责读取第 4 号字段，支持 protobuf 中同一嵌套消息分段编码的情况。各分段的总长度一起计入限制。

## 常规回归

从 `YSM-Tools` 目录运行下列命令。JDK 17 和样例路径按实际环境设置。未提供 `physicsSample` 时只测试合成模型及现有格式用例。

```powershell
$env:JAVA_HOME = 'C:\Program Files\Zulu\zulu-17'
$sample = Join-Path $env:USERPROFILE 'Downloads\homewool_phys.zip'
.\vibeview-core\gradlew.bat -p vibeview-core checkModelExport installDist "-PphysicsSample=$sample"
```

[ModelExportCheck](../vibeview-core/src/test/java/vibeview/core/ModelExportCheck.java) 覆盖中文路径、作者预览和生成预览、命名标识、物理修改导致自动标识改变、配置缺失、错误骨骼、分段消息和长度限制。指定样例时，从 ZIP 生成导出请求，在临时目录写出 MXC，再从中读取骨骼和物理数据。测试分别编译源模型和回读结果，逐字节核对 `PhysicsModel` 和 `CompiledPhysicsSpec`，并用回读结果创建 Jolt 世界，检查 180 帧位移过程中每根动态骨骼的返回值。

## 独立上游对照

[对照脚本](reference/check.mjs) 用于检查新旧 schema 的桥接方式。需先完成上面的构建。工作区须有同级上游 Git 仓库、[物理模块准备脚本](prepare.mjs) 缓存的 protoc 3.21.12、Gradle 缓存的 JetBrains annotations、Git 与 tar。此项复验离线运行。

```powershell
node .\physics\reference\check.mjs --sample $sample
```

为保持与 snap2 的接口一致，容器对照脚本从历史提交 `967b8cd` 提取 `RawModelAssembler`、`RawModelDiagnostic`、`PlayerModelFiles` 和协议文件，生成包含 `physics` 的 `ModelDataProto`。其余依赖沿用工具箱的 snap2 库和同版本 Jolt 解析模块。脚本调整解析入口，使用当前物理解析器，并与实际导出一样应用内置动画过滤。独立 Java 进程加载这四个上游类，直接编译同一份模型，并读取工具箱导出的 MXC。对照代码及生成类位于 `vibeview-core/build/mxc-reference`，不会进入应用的运行类路径。构建过程不切换上游分支，样例及成品的临时副本会在检查后释放。

## 2026-12-26 主线复验

使用原 `homewool_phys.zip` 对照，模型标识、清单、55 个资源与 5 个目标一致，玩家物理为 19,837 字节。双节链与星芒的组合另由共享模块生成 MXC，核对原始目录和 MXC 生成的运行规格一致，并验证初始参数及逐帧参数实际作用。帧率结果见[物理验证](VALIDATION.md)。

## 2026-12-14 样例结果

| 检查项 | homewool_phys.zip |
| --- | --- |
| 模型标识 | `hash:0c171e318ab0d76d34a5c2b9829d5ba3c1faacecdba184297da6121e9faf2444` |
| 清单及资源 | 除导出记录和预览图来源外清单一致，55 个资源哈希全部一致，5 个渲染目标的模型数据一致 |
| 玩家物理 | 19,456 字节的物理定义与上游编译结果一致 |
| Jolt 规格 | 25,155 字节与直接读取源 ZIP 的编译结果一致 |
| 运行检查 | 265 根骨骼，46 根动态骨骼，83 个刚体，46 个关节，0 个距离约束。60 FPS 下 180 帧均为有限值 |
| 样例原有警告 | `animations/main.animation.json` 的 `parallel2` 动作在时间轴 0 秒的第 4 条指令含全角分号。上游同样报告这处 Molang 语法错误，样例原件保持不变 |
