using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

static class ErpPeriods {
    internal static DateTime Today(){return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow,TimeZoneInfo.FindSystemTimeZoneById("Korea Standard Time")).Date;}
    internal static Tuple<DateTime,DateTime> DefaultRange(DateTime today){return Tuple.Create(today.Date.AddDays(-1),today.Date);}

}
sealed class SavedCookie {public string Name{get;set;}public string Value{get;set;}public string Domain{get;set;}public string Path{get;set;}public bool HttpOnly{get;set;}public bool Secure{get;set;}public bool Session{get;set;}public DateTime Expires{get;set;}public int SameSite{get;set;}}
static class SessionStorage {
    static readonly byte[] Entropy=Encoding.UTF8.GetBytes("WooshinDowntime:erp8100:v1");
    internal static void Write(string path,string value){Directory.CreateDirectory(Path.GetDirectoryName(path));byte[] encrypted=ProtectedData.Protect(Encoding.UTF8.GetBytes(value),Entropy,DataProtectionScope.CurrentUser);string temp=path+".tmp";File.WriteAllBytes(temp,encrypted);if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);}
    internal static string Read(string path){if(!File.Exists(path))return null;try{return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(path),Entropy,DataProtectionScope.CurrentUser));}catch(CryptographicException){return null;}catch(IOException){return null;}}
}
static class ErpTests {
    internal static void Run(string path){var lines=new List<string>();Action<bool,string> check=(ok,name)=>{if(!ok)throw new Exception("FAIL "+name);lines.Add("PASS "+name);};try{
        var p=ErpPeriods.DefaultRange(new DateTime(2026,12,15));check(p.Item1==new DateTime(2026,12,14)&&p.Item2==new DateTime(2026,12,15),"어제~오늘 기본 범위");
        p=ErpPeriods.DefaultRange(new DateTime(2026,12,14));check(p.Item1==new DateTime(2026,12,13),"월요일에도 일요일 그대로");
        p=ErpPeriods.DefaultRange(new DateTime(2027,1,1));check(p.Item1==new DateTime(2026,12,31),"기본 날짜 연도 경계");
        var chunks=Analysis.Segments(new DateTime(2024,1,31),new DateTime(2024,3,1)).ToList();check(chunks.Count==3&&chunks[1].Item2==new DateTime(2024,2,29)&&chunks.Sum(x=>(x.Item2-x.Item1).Days+1)==31,"직접 지정 범위 월경계·윤년·양끝 포함");
        check(Analysis.Segments(new DateTime(2026,12,15),new DateTime(2026,12,15)).Count()==1,"하루 범위 조회");bool reversed=false;try{Analysis.Segments(new DateTime(2026,12,15),new DateTime(2026,12,14)).ToList();}catch(ArgumentException){reversed=true;}check(reversed,"역전 범위 거부");
        var rows=CauseTests.Demo();var ranks=Analysis.Calculate(rows,new DateTime(2026,1,26),new DateTime(2026,1,26));CauseAnalysis.Validate(ranks,CauseAnalysis.Build(rows));check(true,"고장수리 합계와 원인 합계 일치");check(!Analysis.Match(new DowntimeRow{reason="점검 교체"})&&Analysis.Match(new DowntimeRow{reason="고장 수리"}),"비가동명 고장·수리 필터");
        CauseTests.Run(check);LocalEditTests.Run(check);using(var f=new MainForm(new string[0]))f.VerifyResultLifecycle(check);using(var f=new MainForm(new string[0]))f.VerifyLocalEditIntegration(check);
        string temp=Path.Combine(Path.GetTempPath(),"ErpSessionTest-"+Guid.NewGuid().ToString("N"));try{SessionStorage.Write(temp,"test-session-not-a-real-cookie");check(SessionStorage.Read(temp)=="test-session-not-a-real-cookie"&&!Encoding.UTF8.GetString(File.ReadAllBytes(temp)).Contains("test-session"),"현재 Windows 사용자 암호화 세션 저장·복구");SessionStorage.Write(temp,"replacement");check(SessionStorage.Read(temp)=="replacement","세션 파일 안전 교체");}finally{if(File.Exists(temp))File.Delete(temp);}
        lines.Add("ALL TESTS PASSED");}catch(Exception ex){Environment.ExitCode=1;lines.Add(ex.ToString());}File.WriteAllLines(path,lines,Encoding.UTF8);}
}
