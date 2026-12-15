param([Parameter(Mandatory)][string] $Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
# The same three facets as src/mark.svg, on a transparent background for light and dark taskbars.
$images = [System.Collections.Generic.List[byte[]]]::new()
$sizes = @(16,20,24,32,40,48,64,128,256)
$topBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255,101,179,255))
$leftBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255,40,134,234))
$rightBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255,18,96,200))
$top = [System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new(0,7),[System.Drawing.PointF]::new(12,0),
    [System.Drawing.PointF]::new(24,7),[System.Drawing.PointF]::new(12,14)
)
$left = [System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new(0,10),[System.Drawing.PointF]::new(10.7,16.2),
    [System.Drawing.PointF]::new(10.7,29.5),[System.Drawing.PointF]::new(0,23.4)
)
$right = [System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new(13.3,16.2),[System.Drawing.PointF]::new(24,10),
    [System.Drawing.PointF]::new(24,23.4),[System.Drawing.PointF]::new(13.3,29.5)
)
foreach ($size in $sizes) {
    $bitmap = [System.Drawing.Bitmap]::new($size,$size)
    $draw = [System.Drawing.Graphics]::FromImage($bitmap)
    $draw.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $draw.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $draw.ScaleTransform($size/32,$size/32)
    $draw.TranslateTransform(3.4,2)
    $draw.ScaleTransform(1.05,0.95)
    $draw.FillPolygon($topBrush,$top)
    $draw.FillPolygon($leftBrush,$left)
    $draw.FillPolygon($rightBrush,$right)
    $stream = [System.IO.MemoryStream]::new()
    $bitmap.Save($stream,[System.Drawing.Imaging.ImageFormat]::Png)
    $images.Add($stream.ToArray())
    $draw.Dispose()
    $stream.Dispose()
    $bitmap.Dispose()
}
$topBrush.Dispose()
$leftBrush.Dispose()
$rightBrush.Dispose()
$file = [System.IO.BinaryWriter]::new([System.IO.File]::Create($Destination))
try {
    $file.Write([uint16]0)
    $file.Write([uint16]1)
    $file.Write([uint16]$sizes.Count)
    $offset = 6+16*$sizes.Count
    for ($i=0;$i -lt $sizes.Count;$i++) {
        $n = [byte]($sizes[$i] % 256)
        $file.Write($n)
        $file.Write($n)
        $file.Write([uint16]0)
        $file.Write([uint16]1)
        $file.Write([uint16]32)
        $file.Write([uint32]$images[$i].Length)
        $file.Write([uint32]$offset)
        $offset += $images[$i].Length
    }
    foreach ($image in $images) { $file.Write($image) }
} finally { $file.Dispose() }
