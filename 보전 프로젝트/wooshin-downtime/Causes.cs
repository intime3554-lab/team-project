using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

class CauseLabel {
    internal string Key,Name,Method;
    internal bool Missing;
}
class CauseRecord {
    internal DowntimeRow Source;
    internal CauseLabel Cause;
    internal decimal Hours;
}
class CauseSummary {
    internal string Name,Key;
    internal int Count;
    internal decimal Hours;
    internal bool Missing;
}
class CenterDetails {
    internal string Name,Representative;
    internal List<CauseRecord> Records;
    internal List<CauseSummary> Causes;
}

static class CauseAnalysis {
    sealed class Term {
        internal string Name;
        internal string[] Aliases;
        internal Term(string name,params string[] aliases){Name=name;Aliases=aliases.Select(Compact).ToArray();}
    }
    static readonly Term[] Parts={
        new Term("클램프 실린더","클램프실린더","클램핑실린더"),
        new Term("리프트 실린더","리프트실린더","리프팅실린더"),
        new Term("슬라이드 실린더","슬라이드실린더"),
        new Term("유압 실린더","유압실린더","유압씨린더"),
        new Term("에어 실린더","에어실린더","공압실린더","에어씨린더"),
        new Term("실린더","실린더","씨린더","시린더","cylinder"),
        new Term("유압 호스","유압호스","오일호스"),
        new Term("에어 호스","에어호스","공압호스","에어튜브"),
        new Term("냉각수 호스","냉각수호스","냉각호스"),
        new Term("호스","호스","hose"),
        new Term("유압 펌프","유압펌프","오일펌프"),
        new Term("냉각수 펌프","냉각수펌프","냉각펌프"),
        new Term("펌프","펌프","pump"),
        new Term("서보 모터","서보모터","서보모타","servomotor"),
        new Term("모터","모터","모타","motor"),
        new Term("근접 센서","근접센서","근접센사"),
        new Term("위치 센서","위치센서","위치센사"),
        new Term("압력 센서","압력센서","압력센사"),
        new Term("광전 센서","광전센서","포토센서","포토센사"),
        new Term("센서","센서","센사","쎈서","쎈사","sensor"),
        new Term("리미트 스위치","리미트스위치","리미트스윗치","리미트스위취"),
        new Term("스위치","스위치","스윗치"),
        new Term("솔레노이드 밸브","솔레노이드밸브","솔밸브","솔레노이드벨브"),
        new Term("밸브","밸브","벨브","valve"),
        new Term("베어링","베어링","베아링","bearing"),
        new Term("체인","체인","체인벨트","chain"),
        new Term("타이밍 벨트","타이밍벨트"),
        new Term("벨트","벨트","belt"),
        new Term("감속기","감속기"),new Term("기어","기어","gear"),
        new Term("인버터","인버터","인버타","inverter"),
        new Term("전선","전선"),new Term("케이블","케이블","cable"),
        new Term("용접 토치","용접토치","웰딩토치"),
        new Term("용접 팁","용접팁","웰딩팁"),
        new Term("토치","토치","torch"),new Term("팁","팁"),
        new Term("로봇","로봇","로보트","로보트","robot"),
        new Term("클램프","클램프","클램핑"),new Term("척","척","chuck"),
        new Term("컨베이어","컨베이어","콘베어","컨베어","콘베이어","conveyor"),
        new Term("금형","금형"),new Term("볼트","볼트","bolt"),
        new Term("너트","너트","nut"),new Term("스프링","스프링","spring"),
        new Term("필터","필터","휠터","filter"),new Term("씰","씰","실링","오일씰","오일실"),
        new Term("엔코더","엔코더","엔코다","encoder"),
        new Term("냉각기","냉각기","칠러","chiller"),
        new Term("컴프레서","컴프레서","콤프레서","콤프레샤","콤프레셔")
    };
    static readonly Term[] Symptoms={
        new Term("누유","누유","오일누출","기름누출","유압유누출","기름샘","오일샘"),
        new Term("누수","누수","냉각수누출","냉각수샘","물샘"),
        new Term("누설","누설","에어누출","공기누출","에어샘"),
        new Term("동작불량","동작불량","작동불량","작동이상","동작이상"),
        new Term("미동작","미동작","미작동","작동안됨","동작안됨","작동불가","동작불가"),
        new Term("원점복귀불량","원점복귀오류","원점복귀불량","원점미복귀"),
        new Term("전진불량","전진불량","전진이상","전진안됨"),new Term("후진불량","후진불량","후진이상","후진안됨"),
        new Term("통신오류","통신오류","통신에러"),
        new Term("송신오류","송신오류","송신에러"),new Term("수신오류","수신오류","수신에러"),
        new Term("오작동","오작동","오동작"),
        new Term("미감지","미감지","감지불가","감지안됨","검출불가","미검출"),
        new Term("오감지","오감지","오검출"),
        new Term("파손","파손","깨짐","깨져"),
        new Term("균열","균열","크랙","crack"),
        new Term("마모","마모","마멸"),new Term("변형","변형","휘어짐","휨"),
        new Term("풀림","풀림","느슨함"),new Term("이탈","이탈","빠짐"),
        new Term("단선","단선"),new Term("단락","단락","쇼트","short"),
        new Term("과열","과열","오버히트"),new Term("과부하","과부하","오버로드"),
        new Term("소음","소음","이상음"),new Term("진동","진동"),
        new Term("막힘","막힘","막혀","폐색"),new Term("오염","오염","이물질부착"),
        new Term("압력저하","압력저하","압력부족","저압"),
        new Term("접촉불량","접촉불량","접점불량"),
        new Term("위치이탈","위치이탈","위치틀어짐","위치어긋남"),
        new Term("미끄러짐","미끄러짐","슬립")
    };
    internal static string Normalize(string text){return Regex.Replace((text??"").Normalize(NormalizationForm.FormKC).Trim(),@"\s+"," ");}
    static string Compact(string text){return Regex.Replace(Normalize(text).ToLowerInvariant(),@"\s+","");}
    static List<Term> FindTerms(Term[] terms,string text){
        var matches=terms.Select(t=>new {Term=t,Hits=t.Aliases.Where(text.Contains).ToArray()}).Where(x=>x.Hits.Length>0).ToList();
        // A specific term covers its own generic aliases: 에어실린더 is not two parts.
        return matches.Where(m=>!matches.Any(other=>other.Term!=m.Term&&m.Hits.All(hit=>other.Hits.Any(h=>h.Length>hit.Length&&h.Contains(hit))))).Select(m=>m.Term).ToList();
    }
    internal static CauseLabel Classify(string remark){
        string original=Normalize(remark),text=Compact(remark);
        if(original.Length==0)return new CauseLabel{Key="missing:",Name="내용 미입력",Method="내용 미입력",Missing=true};
        var parts=FindTerms(Parts,text);var symptoms=FindTerms(Symptoms,text);
        // Multiple candidates, negation and uncertainty require reading the original record.
        bool ambiguous=Regex.IsMatch(text,@"없음|없다|없었|아님|아니|정상|무이상|여부|의심|추정|예상|확인필요|미확인|예정|[?？]");
        if(parts.Count==1&&symptoms.Count==1&&!ambiguous){
            var qualifiers=Regex.Matches(text,@"\d+(?:번|호기|호|공정|라인)|좌측|우측|왼쪽|오른쪽|상부|하부|전면|후면").Cast<Match>().Select(m=>m.Value).ToList();
            foreach(var alias in parts[0].Aliases){int at=text.IndexOf(alias,StringComparison.Ordinal);if(at<0)continue;var before=Regex.Match(text.Substring(0,at),@"\d+$");var after=Regex.Match(text.Substring(at+alias.Length),@"^\d+");if(before.Success)qualifiers.Add("번호"+before.Value);if(after.Success)qualifiers.Add("번호"+after.Value);}
            var tags=qualifiers.Distinct().OrderBy(s=>s,StringComparer.Ordinal).ToArray();
            string suffix=tags.Length==0?"":" ["+string.Join("·",tags)+"]";
            string name=parts[0].Name+" "+symptoms[0].Name+suffix;
            return new CauseLabel{Key="rule:"+name,Name=name,Method="부품·증상 일치"};
        }
        // Exact normalized text only when the recorded symptom/part is ambiguous or absent.
        return new CauseLabel{Key="text:"+original.ToLowerInvariant(),Name=original,Method="원문별 구분"};
    }
    internal static Dictionary<string,CenterDetails> Build(List<DowntimeRow> rows){
        var result=new Dictionary<string,CenterDetails>(StringComparer.Ordinal);
        foreach(var center in rows.Where(Analysis.Match).GroupBy(r=>r.workCenter.Trim(),StringComparer.Ordinal)){
            var records=center.Select(r=>new CauseRecord{Source=r,Cause=Classify(r.remark),Hours=Analysis.ParseHours(r.duration)}).ToList();
            var groups=records.GroupBy(r=>r.Cause.Key,StringComparer.Ordinal).Select(g=>new CauseSummary{Key=g.Key,Name=g.First().Cause.Name,Missing=g.First().Cause.Missing,Count=g.Count(),Hours=g.Sum(x=>x.Hours)}).OrderByDescending(x=>x.Hours).ThenByDescending(x=>x.Count).ThenBy(x=>x.Name,StringComparer.Ordinal).ToList();
            result[center.Key]=new CenterDetails{Name=center.Key,Records=records,Causes=groups,Representative=groups.Where(g=>!g.Missing).Select(g=>g.Name).FirstOrDefault()??"원인 확인 불가"};
        }
        return result;
    }
    internal static void Validate(List<Ranking> rankings,Dictionary<string,CenterDetails> details){
        if(rankings.Count!=details.Count)throw new InvalidOperationException("원인 분석과 워크센터 수가 일치하지 않습니다.");
        foreach(var r in rankings){CenterDetails d;if(!details.TryGetValue(r.Name,out d)||d.Records.Count!=r.Count||d.Causes.Sum(c=>c.Count)!=r.Count||d.Causes.Sum(c=>c.Hours)!=r.Hours)throw new InvalidOperationException("원인별 합계가 워크센터 집계와 일치하지 않습니다.");}
    }
}

class CauseDetailsForm:Form {
    public CauseDetailsForm(CenterDetails center,DateTime from,DateTime to){
        Text="비가동 확인 · "+center.Name;Size=new Size(1140,820);MinimumSize=new Size(940,660);StartPosition=FormStartPosition.CenterParent;Font=new Font("맑은 고딕",10);BackColor=Color.FromArgb(243,246,250);
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=7,Padding=new Padding(18)};
        root.RowStyles.Add(new RowStyle(SizeType.Absolute,60));root.RowStyles.Add(new RowStyle(SizeType.Absolute,44));root.RowStyles.Add(new RowStyle(SizeType.Percent,36));root.RowStyles.Add(new RowStyle(SizeType.Absolute,32));root.RowStyles.Add(new RowStyle(SizeType.Percent,64));root.RowStyles.Add(new RowStyle(SizeType.Absolute,90));root.RowStyles.Add(new RowStyle(SizeType.Absolute,38));Controls.Add(root);
        root.Controls.Add(new Label{Text=center.Name+"\n"+from.ToString("yyyy-MM-dd")+" ~ "+to.ToString("yyyy-MM-dd")+" · 대표 원인: "+center.Representative,Font=new Font("맑은 고딕",11,FontStyle.Bold),Dock=DockStyle.Fill,AutoEllipsis=true},0,0);
        root.Controls.Add(new Label{Text="원문에 근거한 자동 분류입니다. 같은 부품·증상만 합산하며, 판단이 어려운 내용은 원문별로 유지합니다.\n내용 미입력은 전체 합계에 포함하고 대표 원인 선정에서는 제외합니다.",Dock=DockStyle.Fill,ForeColor=Color.FromArgb(71,85,105)},0,1);
        var causes=Table();causes.Columns.Add("cause","원인별 요약");causes.Columns.Add("count","횟수");causes.Columns.Add("time","누적 비가동시간");causes.Columns[0].FillWeight=65;causes.Columns[1].FillWeight=15;causes.Columns[2].FillWeight=35;
        foreach(var c in center.Causes)causes.Rows.Add(c.Name,c.Count.ToString("N0")+"회",Analysis.FormatHours(c.Hours));root.Controls.Add(causes,0,2);
        root.Controls.Add(new Label{Text=string.Format("전체 대상 기록 {0:N0}건 · {1}  /  행을 선택하면 아래에서 원문 전체를 확인할 수 있습니다.",center.Records.Count,Analysis.FormatHours(center.Records.Sum(r=>r.Hours))),Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleLeft},0,3);
        var records=Table();records.RowTemplate.Height=48;records.Columns.Add("date","비가동일자");records.Columns.Add("reason","비가동명");records.Columns.Add("remark","비가동내용 (원문)");records.Columns.Add("hours","시간");records.Columns.Add("cause","분류된 원인");
        records.Columns[0].FillWeight=18;records.Columns[1].FillWeight=23;records.Columns[2].FillWeight=58;records.Columns[3].FillWeight=12;records.Columns[4].FillWeight=40;
        records.Columns[2].DefaultCellStyle.WrapMode=DataGridViewTriState.True;records.Columns[4].DefaultCellStyle.WrapMode=DataGridViewTriState.True;
        var ordered=center.Records.OrderBy(r=>r.Source.date,StringComparer.Ordinal).ThenBy(r=>r.Source.start,StringComparer.Ordinal).ThenBy(r=>r.Source.recordId,StringComparer.Ordinal).ToList();
        foreach(var r in ordered)records.Rows.Add(r.Source.date,r.Source.reason,string.IsNullOrWhiteSpace(r.Source.remark)?"내용 미입력":r.Source.remark,r.Hours.ToString("N2")+" 시간",r.Cause.Name);root.Controls.Add(records,0,4);
        var full=new TextBox{Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical,Dock=DockStyle.Fill,BackColor=Color.White};
        Action show=()=>{if(records.CurrentRow==null){full.Clear();return;}var r=ordered[records.CurrentRow.Index];full.Text="분류: "+r.Cause.Name+" · "+r.Cause.Method+Environment.NewLine+"원문: "+(string.IsNullOrWhiteSpace(r.Source.remark)?"내용 미입력":r.Source.remark);};
        records.SelectionChanged+=(s,e)=>show();show();root.Controls.Add(full,0,5);
        var close=new Button{Text="닫기",Dock=DockStyle.Right,Width=100,DialogResult=DialogResult.OK};root.Controls.Add(close,0,6);CancelButton=close;AcceptButton=close;
    }
    static DataGridView Table(){var t=new DataGridView{Dock=DockStyle.Fill,ReadOnly=true,AllowUserToAddRows=false,AllowUserToDeleteRows=false,AllowUserToResizeRows=false,RowHeadersVisible=false,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill,SelectionMode=DataGridViewSelectionMode.FullRowSelect,MultiSelect=false,BackgroundColor=Color.White,BorderStyle=BorderStyle.None,EnableHeadersVisualStyles=false,ColumnHeadersHeight=36};t.ColumnHeadersDefaultCellStyle.BackColor=Color.FromArgb(29,49,78);t.ColumnHeadersDefaultCellStyle.ForeColor=Color.White;t.AlternatingRowsDefaultCellStyle.BackColor=Color.FromArgb(244,247,251);t.RowTemplate.Height=34;t.ColumnAdded+=(s,e)=>e.Column.SortMode=DataGridViewColumnSortMode.NotSortable;return t;}
}

static class CauseTests {
    internal static void Run(Action<bool,string> check){
        check(CauseAnalysis.Classify("실린더 누유로 교체").Key==CauseAnalysis.Classify("실린더 오일 누출").Key,"동일 부품·증상 동의어 합산");
        check(CauseAnalysis.Classify("실린더 누유").Key!=CauseAnalysis.Classify("실린더 동작불량").Key,"다른 증상 분리");
        check(CauseAnalysis.Classify("센서 동작불량").Key!=CauseAnalysis.Classify("실린더 동작불량").Key,"다른 부품 분리");
        check(CauseAnalysis.Classify("실린더 교체").Key!=CauseAnalysis.Classify("실린더 점검").Key,"조치만 있는 문구 별도 유지");
        check(CauseAnalysis.Classify("실린더 누유 없음").Method=="원문별 구분","부정 표현을 원인으로 확정하지 않음");
        check(CauseAnalysis.Classify("센서 오감지 및 미감지").Method=="원문별 구분","복수 증상은 원문별 유지");
        check(CauseAnalysis.Classify("클램프 실린더 누유").Name=="클램프 실린더 누유","구체적 부품이 일반 부품과 중복되지 않음");
        check(CauseAnalysis.Classify("1번 실린더 누유").Key!=CauseAnalysis.Classify("2번 실린더 누유").Key,"부품 위치·번호 구분");
        check(CauseAnalysis.Classify("실린더 1 누유").Key!=CauseAnalysis.Classify("실린더 2 누유").Key,"부품 인접 번호 구분");
        var day=new DateTime(2026,1,26);Func<string,string,DowntimeRow> row=(text,h)=>new DowntimeRow{workCenter="검증 설비",reason="설비고장수리",remark=text,duration=h,date="2026-01-26"};
        var rows=new List<DowntimeRow>{row("실린더 누유로 교체","2"),row("실린더 오일 누출","3"),row("실린더 작동불량","4"),row("","20")};
        var details=CauseAnalysis.Build(rows);CauseAnalysis.Validate(Analysis.Calculate(rows,day,day),details);var center=details["검증 설비"];
        check(center.Representative=="실린더 누유","누적 시간으로 대표 선정·빈 내용 제외");
        check(center.Causes.Sum(c=>c.Hours)==29&&center.Causes.Sum(c=>c.Count)==4,"빈 내용 포함 원인 합계 일치");
        check(CauseAnalysis.Build(new List<DowntimeRow>{row(" ","1")})["검증 설비"].Representative=="원인 확인 불가","전부 빈 내용 처리");
        var excluded=row("실린더 누유","99");excluded.reason="LOT 교환";rows.Add(excluded);check(CauseAnalysis.Build(rows)["검증 설비"].Records.Count==4,"기존 비가동명 필터 유지");
        check(CauseAnalysis.Classify(" \r\n").Missing,"공백·줄바꿈만 있는 내용 처리");
        check(rows[0].remark=="실린더 누유로 교체","원문 보존");
        var mostFrequent=new List<DowntimeRow>{row("실린더 누유","1"),row("실린더 오일 누출","1"),row("실린더 누유 수리","1"),row("센서 미감지","4")};
        check(CauseAnalysis.Build(mostFrequent)["검증 설비"].Representative=="센서 미감지","횟수보다 누적 시간 우선");
    }
    internal static List<DowntimeRow> Demo(){return new List<DowntimeRow>{
        new DowntimeRow{workCenter="예시 설비 A",reason="설비고장수리",remark="실린더 누유로 교체",date="2026-01-26",duration="2",start="08:00"},
        new DowntimeRow{workCenter="예시 설비 A",reason="설비고장수리",remark="실린더 오일 누출",date="2026-01-26",duration="3",start="10:00"},
        new DowntimeRow{workCenter="예시 설비 A",reason="설비고장수리",remark="실린더 동작불량",date="2026-01-26",duration="4",start="14:00"},
        new DowntimeRow{workCenter="예시 설비 A",reason="설비수리",remark="",date="2026-01-26",duration="6",start="18:00"},
        new DowntimeRow{workCenter="예시 설비 B",reason="설비고장수리",remark="",date="2026-01-26",duration="1",start="08:00"}
    };}
}
