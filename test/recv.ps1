Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$script:outPath = Join-Path $PSScriptRoot 'inject-result.txt'
$script:errPath = Join-Path $PSScriptRoot 'inject-error.txt'
Remove-Item -LiteralPath $script:outPath -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $script:errPath -ErrorAction SilentlyContinue

$form = New-Object System.Windows.Forms.Form
$form.Text = 'SkyPiano 注入接收端'
$form.Width = 560
$form.Height = 200
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(16, 20, 28)

$tb = New-Object System.Windows.Forms.TextBox
$tb.Multiline = $true
$tb.Dock = 'Fill'
$tb.Font = New-Object System.Drawing.Font('Consolas', 20)
$tb.BackColor = [System.Drawing.Color]::FromArgb(24, 28, 36)
$tb.ForeColor = [System.Drawing.Color]::FromArgb(180, 232, 250)
$tb.BorderStyle = 'None'
$form.Controls.Add($tb)

$form.Add_Shown({
    $form.Activate()
    $tb.Focus()
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 8000
$timer.Add_Tick({
    try {
        $timer.Stop()
        [System.IO.File]::WriteAllText($script:outPath, $tb.Text, [System.Text.Encoding]::UTF8)
    } catch {
        [System.IO.File]::WriteAllText($script:errPath, $_.Exception.ToString(), [System.Text.Encoding]::UTF8)
    } finally {
        $form.Close()
    }
}.GetNewClosure())
$timer.Start()

[System.Windows.Forms.Application]::Run($form)
