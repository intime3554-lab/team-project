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
    internal bool Missing,Excluded;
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
    internal bool Missing,Excluded;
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
        new Term("레이저","레이저","레이져","laser"),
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
    internal static string Normalize(string text){return Regex.Replace((text??"").Normalize(NormalizationForm.FormKC).Trim(),@"\s+"," ");}
    static string Compact(string text){return Regex.Replace(Normalize(text).ToLowerInvariant(),@"\s+","");}
    static List<Term> FindTerms(Term[] terms,string text){
        var matches=terms.Select(t=>new {Term=t,Hits=t.Aliases.Where(text.Contains).ToArray()}).Where(x=>x.Hits.Length>0).ToList();
        // A specific term covers its own generic aliases: 에어실린더 is not two parts.
        return matches.Where(m=>!matches.Any(other=>other.Term!=m.Term&&m.Hits.All(hit=>other.Hits.Any(h=>h.Length>hit.Length&&h.Contains(hit))))).Select(m=>m.Term).ToList();
    }
    static string Family(string name){
        foreach(var family in new[]{"실린더","호스","펌프","모터","센서","스위치","밸브","벨트","토치","팁"})if(name.EndsWith(family,StringComparison.Ordinal))return family;
        return name;
    }
    internal static CauseLabel Classify(string remark){
        string text=Compact(remark);
        if(text.Length==0)return new CauseLabel{Key="missing:",Name="내용 미입력",Method="내용 미입력",Missing=true,Excluded=true};
        var names=FindTerms(Parts,text).Select(p=>Family(p.Name)).Distinct().OrderBy(n=>n,StringComparer.Ordinal).ToArray();
        if(names.Length==0)return new CauseLabel{Key="other:",Name="기타 문제",Method="부품 키워드 없음",Excluded=true};
        string name=string.Join("·",names)+(names.Length>1?" 복합 문제":" 문제");
        return new CauseLabel{Key="part:"+string.Join("|",names),Name=name,Method="부품 키워드 분류"};
    }
    internal static List<CauseSummary> Summarize(IEnumerable<CauseRecord> records){
        return records.GroupBy(r=>r.Cause.Key,StringComparer.Ordinal).Select(g=>new CauseSummary{Key=g.Key,Name=g.First().Cause.Name,Missing=g.First().Cause.Missing,Excluded=g.First().Cause.Excluded,Count=g.Count(),Hours=g.Sum(r=>r.Hours)}).OrderBy(g=>g.Excluded).ThenByDescending(g=>g.Count).ThenByDescending(g=>g.Hours).ThenBy(g=>g.Name,StringComparer.Ordinal).ToList();
    }
    internal static List<CauseSummary> Overall(Dictionary<string,CenterDetails> details){return Summarize(details.Values.SelectMany(d=>d.Records));}
    internal static string Representative(IEnumerable<CauseSummary> causes){return causes.Where(c=>!c.Excluded).OrderByDescending(c=>c.Hours).ThenByDescending(c=>c.Count).ThenBy(c=>c.Name,StringComparer.Ordinal).Select(c=>c.Name).FirstOrDefault()??"대표 원인 확인 불가";}
    internal static string RankLabel(CauseSummary cause,ref int rank){return cause.Excluded?"—":(++rank).ToString(CultureInfo.InvariantCulture);}
    internal static Dictionary<string,CenterDetails> Build(List<DowntimeRow> rows){
        var result=new Dictionary<string,CenterDetails>(StringComparer.Ordinal);
        foreach(var center in rows.Where(Analysis.Match).GroupBy(r=>r.workCenter.Trim(),StringComparer.Ordinal)){
            var records=center.Select(r=>new CauseRecord{Source=r,Cause=Classify(r.remark),Hours=Analysis.ParseHours(r.duration)}).ToList();
            var groups=Summarize(records);
            result[center.Key]=new CenterDetails{Name=center.Key,Records=records,Causes=groups,Representative=Representative(groups)};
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
        root.Controls.Add(new Label{Text="원문에 근거한 자동 분류입니다. 부품 키워드별로 합산하며, 서로 다른 부품은 복합 문제로 한 번 집계합니다.\n기타 문제·내용 미입력은 합계에 포함하고 순위·대표 원인에서 제외합니다.",Dock=DockStyle.Fill,ForeColor=Color.FromArgb(71,85,105)},0,1);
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
        check(CauseAnalysis.Classify("레이저 출력 저하").Name=="레이저 문제","레이저 키워드 분류");
        check(CauseAnalysis.Classify("레이져 알람").Key==CauseAnalysis.Classify("laser 오류").Key,"레이저 동의어 합산");
        check(CauseAnalysis.Classify("실린더 누유").Key==CauseAnalysis.Classify("클램프 실린더 작동불량").Key,"실린더 종류·증상·위치와 관계없이 부품별 합산");
        check(CauseAnalysis.Classify("1번 실린더 누유").Key==CauseAnalysis.Classify("2번 실린더 교체").Key,"같은 부품의 번호별 기록 합산");
        check(CauseAnalysis.Classify("레이저 및 실린더 이상").Name=="레이저·실린더 복합 문제","복수 부품은 복합 문제로 한 번 분류");
        check(CauseAnalysis.Classify("실린더 레이저 레이저").Key==CauseAnalysis.Classify("레이저 실린더").Key,"중복 키워드·등장 순서에 무관한 복합 분류");
        check(CauseAnalysis.Classify("클램프 실린더 누유").Name=="실린더 문제","구체적 부품 안의 일반 부품 중복 방지");
        check(CauseAnalysis.Classify("원인 조사 중").Excluded&&CauseAnalysis.Classify("원인 조사 중").Name=="기타 문제","키워드 없는 내용 별도 표시");
        check(CauseAnalysis.Classify(" \r\n").Missing&&CauseAnalysis.Classify("").Excluded,"빈 내용 별도 표시");
        var day=new DateTime(2026,1,26);Func<string,string,DowntimeRow> row=(text,h)=>new DowntimeRow{workCenter="검증 설비",reason="설비고장수리",remark=text,duration=h,date="2026-01-26"};
        var rows=new List<DowntimeRow>{row("실린더 누유","1"),row("실린더 교체","1"),row("레이저 출력 불량","5"),row("원인 조사","20"),row("","30")};
        var details=CauseAnalysis.Build(rows);CauseAnalysis.Validate(Analysis.Calculate(rows,day,day),details);var c=details["검증 설비"];
        check(c.Causes[0].Name=="실린더 문제"&&c.Causes[0].Count==2,"원인별 순위는 횟수 우선");
        check(c.Representative=="레이저 문제","대표 원인은 시간 우선·기타와 빈 내용 제외");
        check(c.Causes.Sum(g=>g.Count)==5&&c.Causes.Sum(g=>g.Hours)==57,"순위 제외 항목도 전체 횟수·시간에 포함");
        check(CauseAnalysis.Build(new List<DowntimeRow>{row("원인 조사","20"),row("","30")})["검증 설비"].Representative=="대표 원인 확인 불가","분류 가능한 원인이 없을 때 대표 원인 확인 불가");
        var other=row("실린더 누유","99");other.workCenter="다른 설비";rows.Add(other);
        var all=CauseAnalysis.Overall(CauseAnalysis.Build(rows));check(all[0].Name=="실린더 문제"&&all[0].Count==3&&all.Sum(g=>g.Count)==6,"전체 원인 순위는 모든 워크센터 기록을 중복 없이 합산");
        var excluded=row("레이저 문제","99");excluded.reason="점검";rows.Add(excluded);check(CauseAnalysis.Overall(CauseAnalysis.Build(rows)).Sum(g=>g.Count)==6,"비가동명 고장·수리 필터 유지");
        var combo=CauseAnalysis.Build(new List<DowntimeRow>{row("레이저 실린더","2")})["검증 설비"];check(combo.Causes.Count==1&&combo.Causes[0].Count==1&&combo.Causes[0].Hours==2,"복합 원인 기록은 한번 집계");
        check(rows[0].remark=="실린더 누유","원문 보존");
    }
    internal static List<DowntimeRow> Demo(){return new List<DowntimeRow>{
        new DowntimeRow{workCenter="예시 설비 A",reason="설비고장수리",remark="실린더 누유로 교체",date="2026-01-26",duration="2",start="08:00"},
        new DowntimeRow{workCenter="예시 설비 A",reason="설비고장수리",remark="실린더 오일 누출",date="2026-01-26",duration="3",start="10:00"},
        new DowntimeRow{workCenter="예시 설비 A",reason="설비고장수리",remark="실린더 동작불량",date="2026-01-26",duration="4",start="14:00"},
        new DowntimeRow{workCenter="예시 설비 A",reason="설비수리",remark="",date="2026-01-26",duration="6",start="18:00"},
        new DowntimeRow{workCenter="예시 설비 B",reason="설비고장수리",remark="",date="2026-01-26",duration="1",start="08:00"}
    };}
}
