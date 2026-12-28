# Test certificate for sideloading the Store build (publisher CN=EchoPlayTest) on this machine.
# Writes ~/.echoplay-signing/store-test.pfx + store-test.password + store-test.cer (outside the repo).
# Trusting it needs an elevated prompt, printed at the end. Re-running reuses the existing certificate.
$dir = Join-Path $HOME '.echoplay-signing'
New-Item -ItemType Directory -Force $dir | Out-Null
$pfx = Join-Path $dir 'store-test.pfx'
$pwFile = Join-Path $dir 'store-test.password'
$cer = Join-Path $dir 'store-test.cer'

if (-not (Test-Path $pfx)) {
    $cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=EchoPlayTest' -KeyUsage DigitalSignature `
        -FriendlyName 'EchoPlay Store test' -CertStoreLocation 'Cert:\CurrentUser\My' `
        -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}') -NotAfter (Get-Date).AddYears(3)
    $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
    [IO.File]::WriteAllText($pwFile, $pw)
    Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString $pw -AsPlainText -Force) | Out-Null
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
}
Write-Output "pfx: $pfx"
# The default signtool (winCodeSign 2.6.0) fails on SHA256 appx signing ("A required function is not present")
Write-Output "Signed test build (Bash): CSC_LINK=<pfx> CSC_KEY_PASSWORD=<password> npm run build:store -- --config.toolsets.winCodeSign=1.1.0 --config.appx.identityName=EchoPlayTest --config.appx.publisher=CN=EchoPlayTest"
Write-Output "Trust it once, in an administrator PowerShell:"
Write-Output "Import-Certificate -FilePath '$cer' -CertStoreLocation Cert:\LocalMachine\TrustedPeople"
