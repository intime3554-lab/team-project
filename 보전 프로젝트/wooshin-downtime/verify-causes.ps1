$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
Add-Type -AssemblyName System.Web.Extensions
$json=New-Object System.Web.Script.Serialization.JavaScriptSerializer
$json.MaxJsonLength=67108864
$captured=$json.DeserializeObject([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'dist\cause-analysis-inspect.json')))
$assembly=[Reflection.Assembly]::LoadFile((Join-Path $PSScriptRoot 'dist\우신공업 비가동 설비 목록.exe'))
$listType=[Collections.Generic.List``1].MakeGenericType($assembly.GetType('DowntimeRow'))
$rows=$json.Deserialize($json.Serialize($captured['rows']),$listType)
$static=[Reflection.BindingFlags]'Static,NonPublic'
$instance=[Reflection.BindingFlags]'Instance,NonPublic'
function Field($obj,$name){$obj.GetType().GetField($name,$instance).GetValue($obj)}
$invoke=New-Object object[] 3
$invoke[0]=$rows
$invoke[1]=[DateTime]::ParseExact($captured['from'],'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
$invoke[2]=[DateTime]::ParseExact($captured['to'],'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
$rankings=$assembly.GetType('Analysis').GetMethod('Calculate',$static).Invoke($null,$invoke)
$build=New-Object object[] 1
$build[0]=$rows
$causeType=$assembly.GetType('CauseAnalysis')
$details=$causeType.GetMethod('Build',$static).Invoke($null,$build)
$validation=New-Object object[] 2
$validation[0]=$rankings;$validation[1]=$details
$causeType.GetMethod('Validate',$static).Invoke($null,$validation)
if($json.Serialize($rankings) -ne $json.Serialize($captured['rankings'])){throw 'Existing ranking regression'}
$matched=@($captured['rows'] | Where-Object {$_.reason -match '고장|점검|교체|수리'})
$recordCount=0;$missingCount=0;$methods=@{}
foreach($entry in $details.GetEnumerator()){
    $center=$entry.Value
    $records=Field $center 'Records'
    $groups=Field $center 'Causes'
    $expected=@($matched | Where-Object {$_.workCenter.Trim() -ceq $entry.Key})
    [decimal]$expectedHours=0
    foreach($r in $expected){$expectedHours+=[decimal]::Parse($r.duration,[Globalization.CultureInfo]::InvariantCulture)}
    [decimal]$groupHours=0;$groupCount=0
    foreach($g in $groups){$groupHours+=Field $g 'Hours';$groupCount+=Field $g 'Count';if(Field $g 'Missing'){$missingCount+=Field $g 'Count'}}
    if($groupHours -ne $expectedHours -or $groupCount -ne $expected.Count){throw 'Cause aggregate does not match independently summed source rows'}
    $eligible=@($groups | Where-Object {!(Field $_ 'Missing')} | Sort-Object @{Expression={Field $_ 'Hours'};Descending=$true},@{Expression={Field $_ 'Count'};Descending=$true})
    if($eligible.Count -gt 0){$representative=Field $center 'Representative';if($representative -cne (Field $eligible[0] 'Name')){throw 'Representative selection mismatch'}}
    foreach($r in $records){
        $source=Field $r 'Source';$label=Field $r 'Cause'
        $original=@($expected | Where-Object {$_.recordId -ceq $source.recordId})
        if($original.Count -ne 1 -or $original[0].remark -cne $source.remark){throw 'Original remark not preserved'}
        $method=Field $label 'Method';$methods[$method]++
    }
    $recordCount+=$records.Count
}
if($recordCount -ne $matched.Count){throw 'Detail record count mismatch'}
@(
    "PASS live data: $($rows.Count) source rows, $recordCount matched rows, $($details.Count) centers",
    'PASS original rankings unchanged',
    'PASS cause counts and decimal-hour totals match independent source sums',
    'PASS representative uses longest nonempty cause',
    'PASS every original remark preserved',
    "PASS missing-content records separately counted: $missingCount"
) | Tee-Object -FilePath (Join-Path $PSScriptRoot 'cause-real-test-results.txt')
