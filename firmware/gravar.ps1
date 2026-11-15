# Grava o que o ESP32 envia por USB para um ficheiro CSV.
# Uso: .\firmware\gravar.ps1 -Porta COM5 -Segundos 10 -Ficheiro gravacoes\teste.csv
# Fecha antes o Serial Monitor do Arduino IDE: a porta só pode estar aberta num programa.
param(
  [Parameter(Mandatory = $true)][string]$Porta,
  [int]$Segundos = 10,
  [string]$Ficheiro = "gravacao.csv"
)
$ErrorActionPreference = "Stop"

$dir = Split-Path -Parent $Ficheiro
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }

$sp = New-Object System.IO.Ports.SerialPort $Porta, 921600
$sp.ReadTimeout = 1000
$sp.NewLine = "`n"
$sp.Open()
$out = New-Object System.IO.StreamWriter((Join-Path (Get-Location) $Ficheiro), $false)
$fim = (Get-Date).AddSeconds($Segundos)
$n = 0
Write-Host "A gravar $Segundos s de $Porta para $Ficheiro ..."
try {
  while ((Get-Date) -lt $fim) {
    try {
      $linha = $sp.ReadLine().Trim()
      $out.WriteLine($linha)
      $n++
    } catch [System.TimeoutException] {
      Write-Host "Sem dados há 1 s. O ESP32 está ligado e com o sketch carregado?"
    }
  }
} finally {
  $out.Close()
  $sp.Close()
}
Write-Host "Feito: $n linhas em $Ficheiro"
