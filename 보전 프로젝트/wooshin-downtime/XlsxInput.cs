using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Xml;
using System.Xml.Linq;

sealed class InputData {
    internal string Path,Sheet;
    internal List<DowntimeRow> Rows;
    internal int SourceCount,OtherBusinessCount;
    internal DateTime FirstDate,LastDate;
    internal int LatestYear {get{return LastDate.Year;}}
}
sealed class XlsxCell {
    internal string Text,Type,Address;
    internal int Style;
}
static class XlsxInput {
    static readonly XNamespace S="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    static readonly string[] Required={"NO","워크센터명","워크센터비가동명","비가동일자","비가동시간","비가동내용","사업단위"};
    static string Key(string s){return Regex.Replace((s??"").Normalize(NormalizationForm.FormKC),@"\s","");}
    static XDocument Xml(ZipArchive zip,string part){
        var entry=zip.GetEntry(part);if(entry==null)throw new InvalidDataException("엑셀 구성 항목이 없습니다: "+part);
        var settings=new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=536870912};
        using(var stream=entry.Open())using(var reader=XmlReader.Create(stream,settings))return XDocument.Load(reader);
    }
    static string Text(XElement e){return e==null?"":string.Concat(e.Descendants(S+"t").Where(t=>!t.Ancestors(S+"rPh").Any()).Select(t=>t.Value));}
    static int Column(string address){int n=0;foreach(char c in address??""){if(c<'A'||c>'Z')break;n=n*26+c-'A'+1;}return n-1;}
    static string ResolvePart(string target){var uri=new Uri(new Uri("http://package/xl/workbook.xml"),target);if(uri.Host!="package")throw new InvalidDataException("외부 엑셀 시트 연결은 지원하지 않습니다.");return uri.AbsolutePath.TrimStart('/');}
    internal static InputData Read(string path,CancellationToken cancel){
        if(!string.Equals(System.IO.Path.GetExtension(path),".xlsx",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("ERP에서 내보낸 .xlsx 파일을 선택해 주세요.");
        if(new FileInfo(path).Length>134217728)throw new InvalidDataException("파일이 너무 큽니다. 128MB 이하의 XLSX 파일을 선택해 주세요.");
        try{
            using(var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))using(var zip=new ZipArchive(file,ZipArchiveMode.Read)){
                var workbook=Xml(zip,"xl/workbook.xml");var relationships=Xml(zip,"xl/_rels/workbook.xml.rels");
                var shared=zip.GetEntry("xl/sharedStrings.xml")==null?new List<string>():Xml(zip,"xl/sharedStrings.xml").Root.Elements(S+"si").Select(Text).ToList();
                var formats=new Dictionary<int,string>();var cellFormats=new List<int>();
                if(zip.GetEntry("xl/styles.xml")!=null){var styles=Xml(zip,"xl/styles.xml");foreach(var f in styles.Descendants(S+"numFmt"))formats[(int)f.Attribute("numFmtId")]=(string)f.Attribute("formatCode");var xfs=styles.Root.Element(S+"cellXfs");if(xfs!=null)cellFormats=xfs.Elements(S+"xf").Select(x=>(int?)x.Attribute("numFmtId")??0).ToList();}
                bool date1904=workbook.Root.Element(S+"workbookPr")!=null&&new[]{"1","true"}.Contains((string)workbook.Root.Element(S+"workbookPr").Attribute("date1904"));
                var candidates=new List<Tuple<string,XDocument,int,Dictionary<string,int>>>();
                foreach(var sheet in workbook.Descendants(S+"sheet")){
                    cancel.ThrowIfCancellationRequested();string relId=(string)sheet.Attribute(XName.Get("id","http://schemas.openxmlformats.org/officeDocument/2006/relationships"));
                    var rel=relationships.Root.Elements().FirstOrDefault(e=>(string)e.Attribute("Id")==relId);if(rel==null)continue;if((string)rel.Attribute("TargetMode")=="External")throw new InvalidDataException("외부 연결 시트는 지원하지 않습니다.");
                    var doc=Xml(zip,ResolvePart((string)rel.Attribute("Target")));int fallback=0;
                    foreach(var row in doc.Descendants(S+"sheetData").Elements(S+"row").Take(30)){
                        fallback++;var values=Cells(row,shared);var map=new Dictionary<string,int>(StringComparer.Ordinal);foreach(var pair in values){string name=Key(pair.Value.Text);if(name.Length>0){if(map.ContainsKey(name))map[name]=-1;else map[name]=pair.Key;}}
                        if(Required.All(k=>map.ContainsKey(k)&&map[k]>=0)){candidates.Add(Tuple.Create((string)sheet.Attribute("name"),doc,(int?)row.Attribute("r")??fallback,map));break;}
                    }
                }
                if(candidates.Count==0)throw new InvalidDataException("자료 시트를 찾지 못했습니다. 필수 열: "+string.Join(", ",Required)+". 제목이 아닌 열 이름 행이 포함된 ERP 원본 파일을 선택해 주세요.");
                if(candidates.Count>1)throw new InvalidDataException("분석 가능한 자료 시트가 여러 개입니다. 한 자료 시트만 포함한 파일을 선택해 주세요.");
                var chosen=candidates[0];var result=new InputData{Path=path,Sheet=chosen.Item1,Rows=new List<DowntimeRow>()};var ids=new HashSet<string>(StringComparer.Ordinal);int number=0;
                foreach(var row in chosen.Item2.Descendants(S+"sheetData").Elements(S+"row")){
                    cancel.ThrowIfCancellationRequested();number=(int?)row.Attribute("r")??number+1;if(number<=chosen.Item3)continue;
                    var values=Cells(row,shared);if(values.Values.All(c=>string.IsNullOrWhiteSpace(c.Text)))continue;
                    result.SourceCount++;if(result.SourceCount>1000000)throw new InvalidDataException("100만 행을 초과한 파일은 지원하지 않습니다.");
                    Func<string,XlsxCell> get=k=>{XlsxCell c;int col=chosen.Item4[k];return values.TryGetValue(col,out c)?c:new XlsxCell{Text="",Type="",Address="열 "+(col+1)+", "+number+"행"};};
                    if(get("사업단위").Type=="e")throw CellError(chosen.Item1,get("사업단위"),"엑셀 오류 값이 있습니다.");
                    string business=Key(get("사업단위").Text);if(business.Length==0)throw CellError(chosen.Item1,get("사업단위"),"사업단위가 비어 있습니다.");
                    if(business!="당진공장"){result.OtherBusinessCount++;continue;}
                    foreach(string k in Required){if(get(k).Type=="e")throw CellError(chosen.Item1,get(k),"엑셀 오류 값이 있습니다.");}
                    string id=Id(get("NO"),chosen.Item1);if(!ids.Add(id))throw CellError(chosen.Item1,get("NO"),"중복된 기록번호입니다: "+id);
                    string center=get("워크센터명").Text.Trim();if(center.Length==0)throw CellError(chosen.Item1,get("워크센터명"),"워크센터명이 비어 있습니다.");
                    var date=Date(get("비가동일자"),date1904,chosen.Item1);var durationCell=get("비가동시간");string fmt=Format(durationCell.Style,cellFormats,formats);decimal hours=Hours(durationCell,fmt,chosen.Item1);
                    Func<string,string> optional=k=>chosen.Item4.ContainsKey(k)&&chosen.Item4[k]>=0&&values.ContainsKey(chosen.Item4[k])?values[chosen.Item4[k]].Text:"";
                    result.Rows.Add(new DowntimeRow{row=number,recordId=id,bizUnit="2",workCenter=center,reason=get("워크센터비가동명").Text,remark=get("비가동내용").Text,date=date.ToString("yyyy-MM-dd"),duration=hours.ToString(CultureInfo.InvariantCulture),durationText=durationCell.Text,start=optional("비가동시작시간"),end=optional("비가동종료시간")});
                }
                if(result.Rows.Count==0)throw new InvalidDataException("파일에 당진공장의 비가동 기록이 없습니다.");
                result.FirstDate=result.Rows.Min(r=>Analysis.RowDate(r));result.LastDate=result.Rows.Max(r=>Analysis.RowDate(r));return result;
            }
        }catch(InvalidDataException){throw;}catch(XmlException e){throw new InvalidDataException("엑셀 내부 자료를 읽지 못했습니다: "+e.Message);}catch(ArgumentException e){throw new InvalidDataException("올바른 XLSX 파일인지 확인해 주세요: "+e.Message);}
    }
    static Dictionary<int,XlsxCell> Cells(XElement row,List<string> shared){
        var result=new Dictionary<int,XlsxCell>();int fallback=0;
        foreach(var c in row.Elements(S+"c")){
            string address=(string)c.Attribute("r");int index=address==null?fallback:Column(address);fallback=index+1;if(index<0||index>16383)throw new InvalidDataException("유효하지 않은 셀 주소입니다.");
            string type=(string)c.Attribute("t")??"n",value=(string)c.Element(S+"v")??"";
            if(type=="s"){int sharedIndex;if(!int.TryParse(value,out sharedIndex)||sharedIndex<0||sharedIndex>=shared.Count)throw new InvalidDataException("문자열 셀을 읽지 못했습니다: "+address);value=shared[sharedIndex];}else if(type=="inlineStr")value=Text(c.Element(S+"is"));
            result[index]=new XlsxCell{Text=value,Type=type,Style=(int?)c.Attribute("s")??0,Address=address??("열 "+(index+1))};
        }return result;
    }
    static InvalidDataException CellError(string sheet,XlsxCell cell,string message){return new InvalidDataException(sheet+"!"+cell.Address+": "+message);}
    static string Id(XlsxCell c,string sheet){decimal n;if(!decimal.TryParse(c.Text,NumberStyles.Float,CultureInfo.InvariantCulture,out n)||n<=0||decimal.Truncate(n)!=n)throw CellError(sheet,c,"유효한 원본 기록번호(NO)가 필요합니다.");return n.ToString("0",CultureInfo.InvariantCulture);}
    static DateTime Date(XlsxCell c,bool date1904,string sheet){
        DateTime date;string v=c.Text.Trim();string[] formats={"yyyy-MM-dd","yyyy/MM/dd","yyyy.MM.dd","yyyyMMdd","yyyy-MM-dd HH:mm:ss","yyyy-MM-ddTHH:mm:ss"};
        if(DateTime.TryParseExact(v,formats,CultureInfo.InvariantCulture,DateTimeStyles.None,out date))return date.Date;
        double serial;if(c.Type=="n"&&double.TryParse(v,NumberStyles.Float,CultureInfo.InvariantCulture,out serial)&&serial>=1&&serial<2958466){try{return DateTime.FromOADate(serial+(date1904?1462:0)).Date;}catch(ArgumentException){}}
        throw CellError(sheet,c,"비가동일자를 읽지 못했습니다: "+v);
    }
    static string Format(int style,List<int> styles,Dictionary<int,string> formats){int id=style<styles.Count?styles[style]:0;string format;if(formats.TryGetValue(id,out format))return format;return id==20||id==21||id==22||id==45||id==46||id==47?"h:mm":"";}
    static decimal Hours(XlsxCell c,string format,string sheet){
        string value=c.Text.Trim();var clock=Regex.Match(value,@"^(\d+):([0-5]\d)(?::([0-5]\d))?$");if(clock.Success)return decimal.Parse(clock.Groups[1].Value,CultureInfo.InvariantCulture)+decimal.Parse(clock.Groups[2].Value,CultureInfo.InvariantCulture)/60+(clock.Groups[3].Success?decimal.Parse(clock.Groups[3].Value,CultureInfo.InvariantCulture)/3600:0);
        decimal n;if(!decimal.TryParse(value.Replace(",",""),NumberStyles.Float,CultureInfo.InvariantCulture,out n)||n<0)throw CellError(sheet,c,"비가동시간은 0 이상 숫자(소수 시간)여야 합니다: "+value);
        string simple=Regex.Replace(format??"",@"""[^""]*""|\\.","").ToLowerInvariant();if(simple.Contains("h")&&simple.Contains("m"))n*=24;
        return n;
    }
}

enum InputMode {Short,Annual}
sealed class PeriodChoice {
    internal string Name;
    internal DateTime From,To;
    public override string ToString(){return Name+"   ("+From.ToString("yyyy-MM-dd")+" ~ "+To.ToString("yyyy-MM-dd")+")";}
}
static class Periods {
    internal static DateTime KoreaToday(){return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow,TimeZoneInfo.FindSystemTimeZoneById("Korea Standard Time")).Date;}
    internal static List<PeriodChoice> Short(DateTime today){today=today.Date;return new List<PeriodChoice>{new PeriodChoice{Name="어제",From=today.AddDays(-1),To=today.AddDays(-1)},new PeriodChoice{Name="당월",From=new DateTime(today.Year,today.Month,1),To=today.Day==1?today:today.AddDays(-1)}};}
    internal static void ValidateAnnual(InputData input){
        var years=new HashSet<int>(input.Rows.Select(r=>Analysis.RowDate(r).Year));int y=input.LatestYear;
        var missing=Enumerable.Range(y-2,3).Where(year=>!years.Contains(year)).ToList();
        if(missing.Count>0)throw new InvalidDataException("잘못된 파일입니다. 재작년·작년·올해 세 연도의 기록이 모두 필요합니다.\n파일 기준 최신 연도: "+y+"년\n누락 연도: "+string.Join(", ",missing.Select(n=>n+"년"))+"\n세 연도 자료가 들어 있는 엑셀을 다시 선택해 주세요.");
    }
    internal static List<PeriodChoice> Annual(int y){
        var result=new List<PeriodChoice>();string[] names={"재작년","작년","올해","재작년 ~ 작년","작년 ~ 올해","재작년 ~ 올해"};int[] starts={y-2,y-1,y,y-2,y-1,y-2},ends={y-2,y-1,y,y-1,y,y};
        for(int i=0;i<6;i++)result.Add(new PeriodChoice{Name=names[i],From=new DateTime(starts[i],1,1),To=new DateTime(ends[i],12,31)});return result;
    }
    internal static List<DowntimeRow> Select(InputData input,PeriodChoice period){return input.Rows.Where(r=>Analysis.RowDate(r)>=period.From&&Analysis.RowDate(r)<=period.To).ToList();}
}
