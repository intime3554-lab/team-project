using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

static class ErpPeriods {
    internal static readonly string[] Names={"전일","당월 / 월 선택","올해","작년","재작년","재작년 ~ 작년","작년 ~ 올해","재작년 ~ 올해"};
    internal static DateTime Today(){return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow,TimeZoneInfo.FindSystemTimeZoneById("Korea Standard Time")).Date;}
    internal static Tuple<DateTime,DateTime> Select(int index,DateTime today,DateTime month){
        if(index==0){var previous=today.Date.AddDays(today.DayOfWeek==DayOfWeek.Monday?-3:-1);return Tuple.Create(previous,previous);}
        if(index==1)return Tuple.Create(new DateTime(month.Year,month.Month,1),new DateTime(month.Year,month.Month,DateTime.DaysInMonth(month.Year,month.Month)));
        int y=today.Year;int[] starts={y,y-1,y-2,y-2,y-1,y-2},ends={y,y-1,y-2,y-1,y,y};if(index<2||index>7)throw new ArgumentOutOfRangeException("index");return Tuple.Create(new DateTime(starts[index-2],1,1),new DateTime(ends[index-2],12,31));
    }
}
sealed class SavedCookie {public string Name{get;set;}public string Value{get;set;}public string Domain{get;set;}public string Path{get;set;}public bool HttpOnly{get;set;}public bool Secure{get;set;}public bool Session{get;set;}public DateTime Expires{get;set;}public int SameSite{get;set;}}
static class SessionStorage {
    static readonly byte[] Entropy=Encoding.UTF8.GetBytes("WooshinDowntime:erp8100:v1");
    internal static void Write(string path,string value){Directory.CreateDirectory(Path.GetDirectoryName(path));byte[] encrypted=ProtectedData.Protect(Encoding.UTF8.GetBytes(value),Entropy,DataProtectionScope.CurrentUser);string temp=path+".tmp";File.WriteAllBytes(temp,encrypted);if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);}
    internal static string Read(string path){if(!File.Exists(path))return null;try{return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(path),Entropy,DataProtectionScope.CurrentUser));}catch(CryptographicException){return null;}catch(IOException){return null;}}
}
static class ErpTests {
    internal static void Run(string path){var lines=new List<string>();Action<bool,string> check=(ok,name)=>{if(!ok)throw new Exception("FAIL "+name);lines.Add("PASS "+name);};try{
        var today=new DateTime(2026,12,10);var month=new DateTime(2026,10,10);var p=ErpPeriods.Select(0,today,month);check(p.Item1==new DateTime(2026,12,9)&&p.Item2==p.Item1,"전일 하루");p=ErpPeriods.Select(1,today,month);check(p.Item1==new DateTime(2026,10,1)&&p.Item2==new DateTime(2026,10,31),"선택 월 전체");check(ErpPeriods.Select(1,today,new DateTime(2024,2,1)).Item2.Day==29,"윤년 월말");check(ErpPeriods.Select(1,new DateTime(2026,12,1),today).Item2.Day==31,"매월 1일에도 월말까지");
        check(ErpPeriods.Names[0]=="전일","버튼·기간 목록의 전일 명칭");
        p=ErpPeriods.Select(0,new DateTime(2026,12,14,11,30,0),month);check(p.Item1==new DateTime(2026,12,11)&&p.Item2==p.Item1,"월요일 전주 금요일 하루 조회");
        p=ErpPeriods.Select(0,new DateTime(2027,3,1),month);check(p.Item1==new DateTime(2027,2,26)&&p.Item2==p.Item1,"월 경계를 넘는 월요일");
        p=ErpPeriods.Select(0,new DateTime(2024,1,1),month);check(p.Item1==new DateTime(2023,12,29)&&p.Item2==p.Item1,"연도 경계를 넘는 월요일");
        p=ErpPeriods.Select(0,new DateTime(2024,3,4),month);check(p.Item1==new DateTime(2024,3,1)&&p.Item2==p.Item1,"월요일은 금요일의 공휴일 여부와 무관");
        var expected=new[]{11,12,11,14,15,16,17};for(int i=0;i<7;i++){p=ErpPeriods.Select(0,new DateTime(2026,12,12).AddDays(i),month);check(p.Item1==new DateTime(2026,12,expected[i])&&p.Item2==p.Item1,"토요일부터 7일간 전일 기준 "+i);}
        int[] a={2026,2025,2024,2024,2025,2024},b={2026,2025,2024,2025,2026,2026};for(int i=2;i<8;i++){p=ErpPeriods.Select(i,today,new DateTime(2020,1,1));check(p.Item1==new DateTime(a[i-2],1,1)&&p.Item2==new DateTime(b[i-2],12,31),ErpPeriods.Names[i]+" 실행 연도 기준 전체 달력 범위");}
        check(ErpPeriods.Select(0,new DateTime(2027,1,1),month).Item1==new DateTime(2026,12,31),"연초 전일");check(ErpPeriods.Select(2,new DateTime(2027,1,1),month).Item1.Year==2027,"새해 기준 연도 갱신");
        p=ErpPeriods.Select(7,today,month);var chunks=Analysis.Segments(p.Item1,p.Item2).ToList();check(chunks.Count==36&&chunks.Sum(x=>(x.Item2-x.Item1).Days+1)==1096,"3년 월별 조회 누락·중복 없음");
        var rows=CauseTests.Demo();var ranks=Analysis.Calculate(rows,new DateTime(2026,1,26),new DateTime(2026,1,26));CauseAnalysis.Validate(ranks,CauseAnalysis.Build(rows));check(true,"고장수리 합계와 원인 합계 일치");check(!Analysis.Match(new DowntimeRow{reason="점검 교체"})&&Analysis.Match(new DowntimeRow{reason="고장 수리"}),"비가동명 고장·수리 필터");
        CauseTests.Run(check);LocalEditTests.Run(check);using(var f=new MainForm(new string[0]))f.VerifyResultLifecycle(check);using(var f=new MainForm(new string[0]))f.VerifyLocalEditIntegration(check);
        string temp=Path.Combine(Path.GetTempPath(),"ErpSessionTest-"+Guid.NewGuid().ToString("N"));try{SessionStorage.Write(temp,"test-session-not-a-real-cookie");check(SessionStorage.Read(temp)=="test-session-not-a-real-cookie"&&!Encoding.UTF8.GetString(File.ReadAllBytes(temp)).Contains("test-session"),"현재 Windows 사용자 암호화 세션 저장·복구");SessionStorage.Write(temp,"replacement");check(SessionStorage.Read(temp)=="replacement","세션 파일 안전 교체");}finally{if(File.Exists(temp))File.Delete(temp);}
        lines.Add("ALL TESTS PASSED");}catch(Exception ex){Environment.ExitCode=1;lines.Add(ex.ToString());}File.WriteAllLines(path,lines,Encoding.UTF8);}
}
