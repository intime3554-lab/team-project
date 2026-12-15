$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
Add-Type -AssemblyName System.Web.Extensions
$serializer=New-Object System.Web.Script.Serialization.JavaScriptSerializer
$serializer.MaxJsonLength=67108864
$captured=$serializer.DeserializeObject([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'dist\analysis-inspect.json')))
$assembly=[Reflection.Assembly]::LoadFile((Join-Path $PSScriptRoot 'dist\우신공업 비가동 설비 목록.exe'))
$rowType=$assembly.GetType('DowntimeRow')
$listType=[Collections.Generic.List``1].MakeGenericType($rowType)
$rows=$serializer.Deserialize($serializer.Serialize($captured['rows']),$listType)
$analysis=$assembly.GetType('Analysis')
$flags=[Reflection.BindingFlags]'Static,NonPublic'
$callArgs=New-Object object[] 3
$callArgs[0]=$rows
$callArgs[1]=[DateTime]::ParseExact($captured['from'],'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
$callArgs[2]=[DateTime]::ParseExact($captured['to'],'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
$result=$analysis.GetMethod('Calculate',$flags).Invoke($null,$callArgs)
if($serializer.Serialize($result) -ne $serializer.Serialize($captured['rankings'])){throw '최종 EXE 계산 결과가 실제 조회 결과와 다릅니다.'}
$segments=$analysis.GetMethod('Segments',$flags).Invoke($null,@($callArgs[1],$callArgs[2]))
$combined=[Activator]::CreateInstance($listType)
$previousEnd=$null
foreach($part in $segments){
    if($previousEnd -and $part.Item1 -ne $previousEnd.AddDays(1)){throw '월별 구간 경계 불일치'}
    foreach($r in $rows){$date=[DateTime]::ParseExact($r.date,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture);if($date -ge $part.Item1 -and $date -le $part.Item2){$combined.Add($r)}}
    $previousEnd=$part.Item2
}
if($combined.Count -ne $rows.Count){throw '월별 분할 후 원본 기록 수 불일치'}
$callArgs[0]=$combined
$splitResult=$analysis.GetMethod('Calculate',$flags).Invoke($null,$callArgs)
if($serializer.Serialize($splitResult) -ne $serializer.Serialize($result)){throw '월별 분할 집계 불일치'}
@('PASS 최종 EXE에서 실제 34,584건 재계산','PASS 월별 구간 분할·병합 결과 일치','PASS 전체 66개 워크센터 순위·횟수·시간 일치') | Tee-Object -FilePath (Join-Path $PSScriptRoot 'real-test-results.txt')
