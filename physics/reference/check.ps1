param([Parameter(Mandatory=$true)][string]$Sample)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$core = "$root/vibeview-core"
$samplePath = (Resolve-Path -LiteralPath $Sample).Path
if (!$env:JAVA_HOME) { $env:JAVA_HOME = 'C:/Program Files/Zulu/zulu-17' }
$java = "$env:JAVA_HOME/bin/java.exe"
$javac = "$env:JAVA_HOME/bin/javac.exe"
$revision = '967b8cd089b8c5e9b80975d2995fb9b3903f5d57'
$protoc = "$root/native-cache/protoc.exe"
if ((Get-FileHash -LiteralPath $protoc).Hash -ne '6EDB2A02F51F65B3E2E8086A643AAC5254B11D71D7D9F55387B475AF696C76E5') {
    throw 'Expected protoc 3.21.12 from physics/prepare.ps1'
}
$gradleHome = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { "$env:USERPROFILE/.gradle" }
$annotations = Get-ChildItem -LiteralPath "$gradleHome/caches/modules-2/files-2.1/org.jetbrains/annotations" -Filter 'annotations-*.jar' -Recurse |
    Where-Object Name -Match '^annotations-[\d.]+\.jar$' | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if (!$annotations) { throw 'JetBrains annotations jar not found in the local Gradle cache' }
$lib = "$core/build/install/vibeview-core/lib"
$classpath = "$core/build/classes/java/main;$core/build/classes/java/test;$core/build/resources/main;$lib/*"
if (!(Test-Path "$lib/ysm-3.0-snap2.jar") -or !(Test-Path "$core/build/classes/java/test/vibeview/core/ModelExportCheck.class")) {
    throw 'Run Gradle testClasses installDist first'
}

# No branch switches, source changes or additional jars in the application.
$build = "$core/build/mxc-reference"
New-Item -ItemType Directory -Force -Path "$build/generated","$build/classes","$build/launcher" | Out-Null
$parser = 'src/main/java/com/elfmcys/ysm/format/parser'
$units = @("$parser/RawModelAssembler.java", "$parser/RawModelDiagnostic.java", "$parser/pojo/manifest/models/PlayerModelFiles.java")
git -C "$root/../YesSteveModel" archive --format=tar "--output=$build/source.tar" $revision $units src/main/proto libs/protoc-gen-quickbuf-1.4.1-ysm-shaded.jar LICENSE
if ($LASTEXITCODE -ne 0) { throw "Cannot read upstream $revision" }
tar -xf "$build/source.tar" -C $build
if ($LASTEXITCODE -ne 0) { throw 'Extracting the reference sources failed' }

$plugin = "$build/protoc-gen-quickbuf.cmd"
Set-Content -LiteralPath $plugin -Encoding ascii -Value '@"%JAVA_HOME%\bin\java.exe" -jar "%~dp0libs\protoc-gen-quickbuf-1.4.1-ysm-shaded.jar"'
& $protoc "--proto_path=$build/src/main/proto" "--plugin=protoc-gen-quickbuf=$plugin" "--quickbuf_out=replace_package=ysm=com.elfmcys.ysm.proto,replace_package=^mixel=com.elfmcys.ysm.proto.mixel,indent=4:$build/generated" 'asset/model/ModelData.proto'
if ($LASTEXITCODE -ne 0) { throw 'Generating ModelDataProto failed' }

# Use the shaded Quickbuf package supplied by snap2.
$generated = "$build/generated/com/elfmcys/ysm/proto/mixel/asset/model/ModelDataProto.java"
$source = [IO.File]::ReadAllText($generated).Replace('us.hebi.quickbuf','com.elfmcys.quickbuf')
[IO.File]::WriteAllText($generated,$source)
$inputs = $units | ForEach-Object { Join-Path $build $_ }
& $javac --release 17 -encoding UTF-8 -cp "$classpath;$annotations" -d "$build/classes" $inputs $generated
if ($LASTEXITCODE -ne 0) { throw 'Compiling the upstream parser failed' }
& $javac --release 17 -encoding UTF-8 -cp "$build/classes;$classpath" -d "$build/launcher" "$PSScriptRoot/MxcReferenceCheck.java"
if ($LASTEXITCODE -ne 0) { throw 'Compiling the comparison tool failed' }
& $java '-Dfile.encoding=UTF-8' -cp "$build/launcher;$classpath" vibeview.core.MxcReferenceCheck "$core/native/ysm.dll" $samplePath "$build/classes"
if ($LASTEXITCODE -ne 0) { throw 'The exported MXC and the reference compiler differ' }
