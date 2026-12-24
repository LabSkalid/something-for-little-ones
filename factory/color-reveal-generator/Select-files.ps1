Add-Type -AssemblyName System.Windows.Forms
$ErrorActionPreference = 'Stop'

try {
    $open = New-Object System.Windows.Forms.OpenFileDialog
    $open.Title = 'Select the black-and-white coloring page'
    $open.Filter = 'Image files (*.png;*.jpg;*.jpeg;*.webp)|*.png;*.jpg;*.jpeg;*.webp|All files (*.*)|*.*'
    $open.Multiselect = $false
    if ($open.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { exit 0 }
    $env:LINE_PATH = $open.FileName

    $open = New-Object System.Windows.Forms.OpenFileDialog
    $open.Title = 'Select the finished colored image'
    $open.Filter = 'Image files (*.png;*.jpg;*.jpeg;*.webp)|*.png;*.jpg;*.jpeg;*.webp|All files (*.*)|*.*'
    $open.Multiselect = $false
    if ($open.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { exit 0 }
    $env:COLOR_PATH = $open.FileName

    $save = New-Object System.Windows.Forms.SaveFileDialog
    $save.Title = 'Save the coloring video'
    $save.Filter = 'MP4 video (*.mp4)|*.mp4'
    $save.DefaultExt = 'mp4'
    $save.AddExtension = $true
    $save.FileName = [IO.Path]::GetFileNameWithoutExtension($env:LINE_PATH) + '-coloring.mp4'
    if ($save.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { exit 0 }
    $env:OUTPUT_PATH = $save.FileName

    Set-Location -LiteralPath $env:FACTORY_ROOT
    Write-Host 'Starting video generation...'
    & node $env:SCRIPT
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Write-Host ''
    Write-Host ('Finished: ' + $env:OUTPUT_PATH)
    exit 0
}
catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
