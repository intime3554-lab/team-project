using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Xml.Linq;

static class Tests {
    internal static void Run(string report,string sample){
        var lines=new List<string>();Action<bool,string> check=(ok,name)=>{if(!ok)throw new Exception("FAIL "+name);lines.Add("PASS "+name);};
        string dir=Path.Combine(Path.GetTempPath(),"WooshinCauseTests",Guid.NewGuid().ToString("N"));Directory.CreateDirectory(dir);
        try{
            CauseTests.Run(check);
            check(!Analysis.Match(Row(1,"2026-01-01","점검",1))&&!Analysis.Match(Row(2,"2026-01-01","교체",1)),"점검·교체 단독 키워드 제외");
            check(Analysis.Match(Row(1,"2026-01-01","고장 수리",1)),"고장·수리 중 하나 이상 포함");
            var records=new List<DowntimeRow>{Row(1,"2024-02-29","설비고장수리",1),Row(2,"2025-12-31","LOT 교환",99),Row(3,"2026-01-01","센서 고장",2),Row(4,"2026-12-09","설비수리",3)};records[0].remark="실린더 누유\n교체";
            string valid=Path.Combine(dir,"valid.xlsx");Fixture.Write(valid,records);var data=XlsxInput.Read(valid,CancellationToken.None);
            check(data.Rows.Count==4&&data.FirstDate==new DateTime(2024,2,29)&&data.LastDate==new DateTime(2026,12,9),"XLSX 제목·헤더·자료 및 날짜 취득");
            check(data.Rows[0].remark==records[0].remark&&data.Rows[0].duration=="1","공유 문자열 원문·줄바꿈과 소수 시간 보존");
            Periods.ValidateAnnual(data);check(true,"고장 기록 없는 연도도 전체 기록으로 연도 검사");
            var annual=Periods.Annual(data.LatestYear);check(annual.Count==6&&annual[0].From.Year==2024&&annual[2].From.Year==2026,"파일 최신 연도로 6개 조회 목록 생성");
            check(annual[3].From==new DateTime(2024,1,1)&&annual[3].To==new DateTime(2025,12,31),"재작년 ~ 작년의 달력 범위");
            var sliced=Periods.Select(data,annual[3]);var rank=Analysis.Calculate(sliced,annual[3].From,annual[3].To);check(sliced.Count==2&&rank.Single().Hours==1&&rank.Single().Count==1,"연도 선택 후 고장·수리 시간만 합산");
            var all=Analysis.Calculate(data.Rows,data.FirstDate,data.LastDate);check(all.Sum(r=>r.Hours)==6&&all.Sum(r=>r.Count)==3,"고장시간 합계·기록당 한 번 집계");
            var details=CauseAnalysis.Build(data.Rows);CauseAnalysis.Validate(all,details);check(true,"원인별 합계와 워크센터 합계 일치");
            var missing=new InputData{Rows=new List<DowntimeRow>{records[0],records[2]},LastDate=new DateTime(2026,1,1)};bool failed=false;try{Periods.ValidateAnnual(missing);}catch(InvalidDataException ex){failed=ex.Message.Contains("2025");}check(failed,"누락된 중간 연도 알림");
            check(Periods.Annual(2026)[5].From==new DateTime(2024,1,1),"실행일과 무관한 파일 기준 연도");
            var shortPeriods=Periods.Short(new DateTime(2026,12,10));check(shortPeriods[0].From==new DateTime(2026,12,9)&&shortPeriods[0].To==new DateTime(2026,12,9),"어제 하루 조회");
            check(shortPeriods[1].From==new DateTime(2026,12,1)&&shortPeriods[1].To==new DateTime(2026,12,9),"당월 1일 ~ 어제 조회");
            var first=Periods.Short(new DateTime(2027,1,1));check(first[1].From==new DateTime(2027,1,1)&&first[1].To==new DateTime(2027,1,1),"매월 1일의 당월은 그달 1일");
            check(first[0].From==new DateTime(2026,12,31),"연초 어제는 전년 말일");check(Periods.Short(new DateTime(2024,3,1))[0].From==new DateTime(2024,2,29),"윤년 어제 조회");
            check(Periods.Select(data,new PeriodChoice{From=new DateTime(2023,1,1),To=new DateTime(2023,1,1)}).Count==0,"선택 기간 기록 없음");
            string bad=Path.Combine(dir,"bad.xlsx");Fixture.Write(bad,new List<DowntimeRow>{records[0],records[0]});Expect(()=>XlsxInput.Read(bad,CancellationToken.None),"중복",check,"중복 기록번호 거부");
            Fixture.Write(bad,records,missingHeader:true);Expect(()=>XlsxInput.Read(bad,CancellationToken.None),"필수 열",check,"필수 열 누락 거부");
            var invalid=Row(9,"2026-01-01","고장",1);invalid.date="bad-date";Fixture.Write(bad,new List<DowntimeRow>{invalid});Expect(()=>XlsxInput.Read(bad,CancellationToken.None),"비가동일자",check,"잘못된 날짜와 셀 위치 안내");
            invalid=Row(9,"2026-01-01","고장",1);invalid.duration="-1";Fixture.Write(bad,new List<DowntimeRow>{invalid});Expect(()=>XlsxInput.Read(bad,CancellationToken.None),"비가동시간",check,"음수 시간 거부");
            Fixture.Write(bad,new List<DowntimeRow>{records[0]},serialDates:true,timeFormat:true,date1904:true,inline:true);var formatted=XlsxInput.Read(bad,CancellationToken.None);check(formatted.Rows[0].date=="2024-02-29"&&Analysis.ParseHours(formatted.Rows[0].duration)==6,"1904 날짜·엑셀 시간 비율·인라인 문자열");
            invalid=Row(9,"2026-01-01","고장",1);invalid.duration="25:30";Fixture.Write(bad,new List<DowntimeRow>{invalid},textDuration:true);check(Analysis.ParseHours(XlsxInput.Read(bad,CancellationToken.None).Rows[0].duration)==25.5m,"시:분 문자열 24시간 초과 취득");
            Fixture.Write(bad,records,extraBusiness:true);var mixed=XlsxInput.Read(bad,CancellationToken.None);check(mixed.LatestYear==2026&&mixed.OtherBusinessCount==1&&mixed.Rows.Count==4,"다른 공장 제외 후 기준 연도 결정");
            var token=new CancellationTokenSource();token.Cancel();failed=false;try{XlsxInput.Read(valid,token.Token);}catch(OperationCanceledException){failed=true;}check(failed,"파일 읽기 중단");
            check(MainForm.CausePreview(new string('가',80)).Length==17,"대표 원인 미리보기 길이");check(MainForm.CsvText("=1+1")=="\"'=1+1\"","CSV 수식 문자열 보호");check(MainForm.Csv(all,details).Contains("대표고장원인"),"CSV 원인 열 포함");
            using(var form=new MainForm(new string[0]))form.VerifyResultLifecycle(check);
            using(var form=new MainForm(new string[0]))form.VerifyUploadFlow(valid,check);
            Expect(()=>MainForm.AttachmentPath(new DataObject(DataFormats.FileDrop,new[]{valid,bad})),"한 개",check,"여러 파일 끌어놓기 거부");
            Expect(()=>MainForm.AttachmentPath(new DataObject(DataFormats.FileDrop,new[]{dir})),"폴더",check,"폴더 끌어놓기 거부");
            Expect(()=>MainForm.AttachmentPath(new DataObject(DataFormats.Text,"엑셀 아님")),"한 개",check,"텍스트 끌어놓기 거부");
            Expect(()=>MainForm.AttachmentPath(new DataObject(DataFormats.FileDrop,new[]{Path.Combine(dir,"missing.xlsx")})),"찾을 수",check,"존재하지 않는 첨부 파일 안내");
            Expect(()=>MainForm.AttachmentPath(new DataObject(DataFormats.FileDrop,new[]{Path.Combine(dir,"data.csv")})),"xlsx",check,"엑셀 이외 확장자 거부");
            if(!string.IsNullOrEmpty(sample)){
                var actual=XlsxInput.Read(sample,CancellationToken.None);check(actual.Rows.Count==12819&&actual.FirstDate==new DateTime(2026,1,1)&&actual.LastDate==new DateTime(2026,12,9),"첨부 ERP 파일 전체 12,819행 취득");
                var actualRank=Analysis.Calculate(actual.Rows,actual.FirstDate,actual.LastDate);CauseAnalysis.Validate(actualRank,CauseAnalysis.Build(actual.Rows));check(true,"첨부 파일의 순위·원인 합계 검증");
                Expect(()=>Periods.ValidateAnnual(actual),"2024",check,"1년짜리 첨부 파일은 연도별 모드에서 거부");
            }
            lines.Add("ALL TESTS PASSED");
        }catch(Exception ex){Environment.ExitCode=1;lines.Add(ex.ToString());}
        finally{foreach(string f in Directory.GetFiles(dir,"*.xlsx"))File.Delete(f);Directory.Delete(dir,false);File.WriteAllLines(report,lines,Encoding.UTF8);}
    }
    internal static DowntimeRow Row(int id,string date,string reason,decimal hours){return new DowntimeRow{recordId=id.ToString(CultureInfo.InvariantCulture),bizUnit="2",workCenter="검증 설비",date=date,reason=reason,duration=hours.ToString(CultureInfo.InvariantCulture),remark="센서 미감지"};}
    static void Expect(Action action,string part,Action<bool,string> check,string name){bool failed=false;try{action();}catch(InvalidDataException e){failed=e.Message.Contains(part);}check(failed,name);}
}

static class Fixture {
    static readonly XNamespace S="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    internal static void Write(string path,List<DowntimeRow> rows,bool missingHeader=false,bool serialDates=false,bool timeFormat=false,bool date1904=false,bool inline=false,bool textDuration=false,bool extraBusiness=false){
        string[] headers={"NO","워크센터명","워크센터비가동명","비가동일자","비가동시간",missingHeader?"기타":"비가동내용","사업단위"};var shared=new List<string>();
        Func<string,string,int,XElement> str=(address,text,style)=>{if(inline)return new XElement(S+"c",new XAttribute("r",address),new XAttribute("t","inlineStr"),new XElement(S+"is",new XElement(S+"t",new XAttribute(XNamespace.Xml+"space","preserve"),text??"")));int index=shared.IndexOf(text??"");if(index<0){index=shared.Count;shared.Add(text??"");}return new XElement(S+"c",new XAttribute("r",address),new XAttribute("t","s"),new XElement(S+"v",index));};
        Func<string,string,int,XElement> num=(address,text,style)=>new XElement(S+"c",new XAttribute("r",address),new XAttribute("s",style),new XElement(S+"v",text));
        var data=new XElement(S+"sheetData");data.Add(new XElement(S+"row",new XAttribute("r",1),str("A1","비가동 조회 검증",0)));var head=new XElement(S+"row",new XAttribute("r",2));for(int c=0;c<headers.Length;c++)head.Add(str(((char)('A'+c))+"2",headers[c],0));data.Add(head);
        int n=2;foreach(var source in rows){n++;var row=new XElement(S+"row",new XAttribute("r",n));row.Add(num("A"+n,source.recordId,0));row.Add(str("B"+n,source.workCenter,0));row.Add(str("C"+n,source.reason,0));if(serialDates){double serial=DateTime.ParseExact(source.date,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToOADate()-(date1904?1462:0);row.Add(num("D"+n,serial.ToString(CultureInfo.InvariantCulture),1));}else row.Add(str("D"+n,source.date,0));row.Add(textDuration?str("E"+n,source.duration,0):num("E"+n,timeFormat?"0.25":source.duration,timeFormat?2:0));row.Add(str("F"+n,source.remark,0));row.Add(str("G"+n,"당진공장",0));data.Add(row);}
        if(extraBusiness){n++;data.Add(new XElement(S+"row",new XAttribute("r",n),num("A"+n,"999",0),str("B"+n,"다른 설비",0),str("C"+n,"고장",0),str("D"+n,"2030-01-01",0),num("E"+n,"1",0),str("F"+n,"고장",0),str("G"+n,"화성공장",0)));}
        using(var file=File.Create(path))using(var zip=new ZipArchive(file,ZipArchiveMode.Create)){
            Put(zip,"xl/workbook.xml",new XDocument(new XElement(S+"workbook",new XElement(S+"workbookPr",new XAttribute("date1904",date1904?"1":"0")),new XElement(S+"sheets",new XElement(S+"sheet",new XAttribute("name","자료"),new XAttribute("sheetId","1"),new XAttribute(XName.Get("id","http://schemas.openxmlformats.org/officeDocument/2006/relationships"),"r1"))))));
            XNamespace rel="http://schemas.openxmlformats.org/package/2006/relationships";Put(zip,"xl/_rels/workbook.xml.rels",new XDocument(new XElement(rel+"Relationships",new XElement(rel+"Relationship",new XAttribute("Id","r1"),new XAttribute("Type","http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"),new XAttribute("Target","worksheets/sheet1.xml")))));
            Put(zip,"xl/worksheets/sheet1.xml",new XDocument(new XElement(S+"worksheet",data)));Put(zip,"xl/sharedStrings.xml",new XDocument(new XElement(S+"sst",shared.Select(s=>new XElement(S+"si",new XElement(S+"t",new XAttribute(XNamespace.Xml+"space","preserve"),s))))));
            Put(zip,"xl/styles.xml",new XDocument(new XElement(S+"styleSheet",new XElement(S+"numFmts",new XElement(S+"numFmt",new XAttribute("numFmtId",164),new XAttribute("formatCode","[h]:mm"))),new XElement(S+"cellXfs",new XElement(S+"xf",new XAttribute("numFmtId",0)),new XElement(S+"xf",new XAttribute("numFmtId",14)),new XElement(S+"xf",new XAttribute("numFmtId",164))))));
        }
    }
    static void Put(ZipArchive zip,string name,XDocument doc){using(var stream=zip.CreateEntry(name).Open())doc.Save(stream);}
}

#if QA
static class Verification {
    internal static void Run(string path,string output){
        var source=XlsxInput.Read(path,CancellationToken.None);var serializer=new JavaScriptSerializer{MaxJsonLength=67108864};
        var full=Analysis.Calculate(source.Rows,source.FirstDate,source.LastDate);var causes=CauseAnalysis.Build(source.Rows);CauseAnalysis.Validate(full,causes);
        var daily=Periods.Short(new DateTime(2026,12,10)).Select(period=>{var rows=Periods.Select(source,period);return new {name=period.Name,from=period.From.ToString("yyyy-MM-dd"),to=period.To.ToString("yyyy-MM-dd"),sourceRows=rows.Count,rankings=Analysis.Calculate(rows,period.From,period.To)};}).ToArray();
        string annualError=null;try{Periods.ValidateAnnual(source);}catch(InvalidDataException ex){annualError=ex.Message;}
        var report=new {fileRows=source.Rows.Count,first=source.FirstDate.ToString("yyyy-MM-dd"),last=source.LastDate.ToString("yyyy-MM-dd"),rows=source.Rows,rankings=full,daily=daily,annualError=annualError,causes=causes.Select(pair=>new {center=pair.Key,representative=pair.Value.Representative,groups=pair.Value.Causes.Select(g=>new {name=g.Name,count=g.Count,hours=g.Hours,missing=g.Missing})})};
        File.WriteAllText(output,serializer.Serialize(report),new UTF8Encoding(false));
    }
}
#endif
