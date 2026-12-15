$ErrorActionPreference='Stop'
$base=(Resolve-Path "$PSScriptRoot/..").Path
$cache="$base/native-cache"
$native="$cache/upstream-native"
$java="$cache/upstream-java"
if (!$env:JAVA_HOME) { $env:JAVA_HOME='C:/Program Files/Zulu/zulu-17' }
$jdk=$env:JAVA_HOME
$nativeRev='f8947a263be820384f9520fc3bdebb7190b90af6'
$javaRev='967b8cd089b8c5e9b80975d2995fb9b3903f5d57'
New-Item -ItemType Directory -Force -Path $native,$java | Out-Null
git -C "$base/../YesSteveModel-Native" archive --format=tar "--output=$cache/native.tar" $nativeRev modules/physics modules/lib-jni/src/physics modules/core/src/profile.h modules/proto/include/proto/baked/compiled_physics.proto.h third-party/jolt third-party/yalantinglibs LICENSE
if($LASTEXITCODE){throw "Missing YesSteveModel-Native revision $nativeRev"}
tar -xf "$cache/native.tar" -C $native
if($LASTEXITCODE){throw 'Failed to extract native sources'}
git -C "$base/../YesSteveModel" archive --format=tar "--output=$cache/java.tar" $javaRev 'src/main/java/com/elfmcys/ysm/format/parser/Physics*.java' src/main/java/com/elfmcys/ysm/format/schema/model/physics src/main/java/com/elfmcys/ysm/model/resource/client/render/PhysicsSpecCompiler.java src/main/proto/asset/model/data/physics.proto src/main/proto/baked/compiled_physics.proto libs/protoc-gen-quickbuf-1.4.1-ysm-shaded.jar LICENSE
if($LASTEXITCODE){throw "Missing YesSteveModel revision $javaRev"}
tar -xf "$cache/java.tar" -C $java
if($LASTEXITCODE){throw 'Failed to extract parser sources'}

function Prepare-Dependency([string]$id,[string]$name,[string]$commit,[string]$url,[string]$tag,[string]$expected) {
    $src="$cache/$name"
    $folder=if ($id -eq 'ylt') {'yalantinglibs'} else {$id}
    if (!(Test-Path $src)) {
        git clone --depth 1 --single-branch --branch $tag $url $src
        if($LASTEXITCODE){throw "Clone failed for $name"}
    }
    if ((git -C $src rev-parse HEAD) -ne $commit) {throw "Unexpected $name revision"}
    # The patches overlap. Check the combined result before applying the series.
    $diff="$cache/$id.diff"
    git -C $src diff --binary --full-index "--output=$diff" HEAD
    if($LASTEXITCODE){throw "Cannot read $name diff"}
    if ((Get-Item $diff).Length -eq 0) {
        foreach($line in (Get-Content "$native/third-party/$folder/conandata.yml")){
            if($line -match 'patch_file: (.+)$'){
                $patch="$native/third-party/$folder/$($Matches[1])"
                git -C $src apply --whitespace=nowarn --ignore-space-change $patch
                if($LASTEXITCODE){throw "Could not apply $patch"}
            }
        }
        git -C $src diff --binary --full-index "--output=$diff" HEAD
        if($LASTEXITCODE){throw "Cannot verify $name patches"}
    }
    if ((Get-FileHash -LiteralPath $diff).Hash -ne $expected){throw "Unexpected changes in $src, preserving local files"}
}
Prepare-Dependency 'jolt' 'JoltPhysics' 'cf16769bb0ede9c45d57d06068ff0689e9702f5c' 'https://github.com/jrouwe/JoltPhysics.git' 'v5.7.0' '817987F97A47A9901322FADEBF53120EBF607D09FE4B9017A90C99A4CD4B1C6E'
Prepare-Dependency 'ylt' 'yalantinglibs' '8c1f2ea927a5a879046067a686599f825a370858' 'https://github.com/alibaba/yalantinglibs.git' '0.6.1' '2BB79E0554FFB7BE629723B27C23BA9F46113C965E3A42DFA6F1C58CF0C7D1D4'

$mimalloc=Get-Item "$cache/conan/p/mimal*/s/src/LICENSE" -ErrorAction SilentlyContinue | Select-Object -First 1
if (!$mimalloc -or !(Test-Path "$cache/conan/p/b/mimal*/p/lib/mimalloc.lib")) {
    if (!(Test-Path "$cache/mimalloc")) {
        git clone --depth 1 --single-branch --branch v3.6.0 https://github.com/microsoft/mimalloc.git "$cache/mimalloc"
        if($LASTEXITCODE){throw "Clone failed for mimalloc"}
    }
    $mimalloc=Get-Item "$cache/mimalloc/LICENSE"
}
$licenses="$PSScriptRoot/licenses"
New-Item -ItemType Directory -Force -Path $licenses | Out-Null
Copy-Item -LiteralPath $mimalloc.FullName -Destination "$licenses/mimalloc.txt"
Copy-Item -LiteralPath "$java/LICENSE" -Destination "$licenses/YesSteveModel.txt"
Copy-Item -LiteralPath "$native/LICENSE" -Destination "$licenses/YesSteveModel-Native.txt"
foreach ($name in 'JoltPhysics','yalantinglibs') {
    Copy-Item -LiteralPath "$cache/$name/LICENSE" -Destination "$licenses/$name.txt"
}

if (!(Test-Path "$cache/protoc.exe")) {
    curl.exe --fail --location https://repo.maven.apache.org/maven2/com/google/protobuf/protoc/3.21.12/protoc-3.21.12-windows-x86_64.exe -o "$cache/protoc.exe"
    if($LASTEXITCODE){throw 'Failed to fetch protoc'}
}
if((Get-FileHash "$cache/protoc.exe").Hash -ne '6EDB2A02F51F65B3E2E8086A643AAC5254B11D71D7D9F55387B475AF696C76E5'){throw 'Unexpected protoc checksum'}
& "$base/vibeview-core/gradlew.bat" -p "$base/vibeview-core" physicsClasspath
if($LASTEXITCODE){throw 'Failed to collect Java dependencies'}

$generated="$cache/generated-physics"
New-Item -ItemType Directory -Force -Path $generated | Out-Null
$proto="$java/src/main/proto"
$plugin="$cache/protoc-gen-quickbuf.cmd"
Set-Content -LiteralPath $plugin -Encoding ascii -Value "@echo off`r`n`"$jdk/bin/java.exe`" -jar `"$java/libs/protoc-gen-quickbuf-1.4.1-ysm-shaded.jar`""
& "$cache/protoc.exe" "--proto_path=$proto" "--plugin=protoc-gen-quickbuf=$plugin" "--quickbuf_out=replace_package=ysm=com.elfmcys.ysm.proto,replace_package=^mixel=com.elfmcys.ysm.proto.mixel,indent=4:$generated" "asset/model/data/physics.proto" "baked/compiled_physics.proto"
if($LASTEXITCODE -ne 0){throw "protoc failed"}

$src="$java/src/main/java/com/elfmcys/ysm"
$physics="$generated/com/elfmcys/ysm/format"
New-Item -ItemType Directory -Force -Path "$physics/parser","$physics/schema/model/physics" | Out-Null
Copy-Item -Path "$src/format/parser/Physics*.java" -Destination "$physics/parser"
Copy-Item -Path "$src/format/schema/model/physics/*.java" -Destination "$physics/schema/model/physics"
# Feed the official compiler the same bind-pose forest preorder as the renderer.
$compiler=Get-Content -Raw -Encoding utf8 "$src/model/resource/client/render/PhysicsSpecCompiler.java"
$compiler=$compiler -replace 'package com.elfmcys.ysm.model.resource.client.render;', 'package com.elfmcys.ysm.format.parser;'
$compiler=$compiler -replace '(?m)^import com.elfmcys.ysm.(?:geckolib3|natives|buffer)\..+;\r?\n',''
$compiler=$compiler -replace '(?s)    public static NativePhysicsAsset compile\(.*?    static CompiledPhysicsSpecProto compileSpec','    static CompiledPhysicsSpecProto compileSpec'
$compiler=$compiler.Replace('List<GeoBone> sortedBones','List<PhysicsBindPose.Bone> sortedBones')
[IO.File]::WriteAllText("$physics/parser/PhysicsSpecCompiler.java",$compiler)
$classes="$cache/physics-classes"
New-Item -ItemType Directory -Force -Path $classes,"$classes/META-INF" | Out-Null
Copy-Item -LiteralPath "$java/LICENSE" -Destination "$classes/META-INF/LICENSE-YesSteveModel.txt"
$files=Get-ChildItem "$generated" -File -Recurse -Filter '*.java'
foreach($file in $files) {
    $source=[IO.File]::ReadAllText($file.FullName)
    $source=$source.Replace('us.hebi.quickbuf','com.elfmcys.quickbuf').Replace('import org.jetbrains.annotations.Nullable;','').Replace('@Nullable','')
    [IO.File]::WriteAllText($file.FullName,$source)
}
$argfile="$cache/physics-java.args"
$paths=$files | ForEach-Object { '"' + $_.FullName.Replace('\','/') + '"' }
[IO.File]::WriteAllLines($argfile,[string[]]$paths)
& "$jdk/bin/javac.exe" --release 17 -encoding UTF-8 -cp "$base/vibeview-core/build/physics-classpath/*" -d $classes "@$argfile"
if($LASTEXITCODE -ne 0){throw "Physics parser compilation failed"}
& "$jdk/bin/jar.exe" cf "$base/vibeview-core/libs/ysm-jolt-physics.jar" -C $classes .
if($LASTEXITCODE -ne 0){throw "Physics parser packaging failed"}
