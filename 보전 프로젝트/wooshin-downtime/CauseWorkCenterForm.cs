using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Windows.Forms;

sealed class CauseCenterRank {
    internal string Name;internal int Count;internal decimal Hours;
    internal List<CauseRecord> Records;
}
static class CauseCenters {
    internal static List<CauseCenterRank> Build(Dictionary<string,CenterDetails> details,string key){
        return details.Values.Select(d=>new CauseCenterRank{Name=d.Name,Records=d.Records.Where(r=>r.Cause.Key==key).ToList()})
            .Where(d=>d.Records.Count>0).Select(d=>{d.Count=d.Records.Count;d.Hours=d.Records.Sum(r=>r.Hours);return d;})
            .OrderByDescending(d=>d.Count).ThenByDescending(d=>d.Hours).ThenBy(d=>d.Name,StringComparer.Ordinal).ToList();
    }
    internal static CenterDetails Filter(Dictionary<string,CenterDetails> details,string name,string key,string causeName){
        CenterDetails center;var records=details.TryGetValue(name,out center)?center.Records.Where(r=>r.Cause.Key==key).ToList():new List<CauseRecord>();
        var causes=CauseAnalysis.Summarize(records);
        return new CenterDetails{Name=name+" · "+causeName,Records=records,Causes=causes,Representative=CauseAnalysis.Representative(causes)};
    }
}
sealed class CauseWorkCenterForm:Form {
    readonly string key,causeName;readonly Func<Dictionary<string,CenterDetails>> read;
    readonly Func<string,DowntimeRow> original;readonly Func<string,bool> edited;readonly Action<string,string,decimal?> apply;
    readonly DateTime begin,end;readonly DataGridView centers=Table(),records=Table();readonly Label total=new Label(),recordLabel=new Label();readonly Button edit=new Button();
    List<CauseCenterRank> rows=new List<CauseCenterRank>();bool refreshing;
    internal CauseWorkCenterForm(string causeKey,string name,Func<Dictionary<string,CenterDetails>> source,Func<string,DowntimeRow> originalReader,Func<string,bool> modified,Action<string,string,decimal?> commit,DateTime from,DateTime to){
        key=causeKey;causeName=name;read=source;original=originalReader;edited=modified;apply=commit;begin=from;end=to;
        Text="워크센터별 횟수 확인 · "+name;Size=new Size(1180,860);MinimumSize=new Size(920,650);StartPosition=FormStartPosition.CenterParent;Font=new Font("맑은 고딕",10);BackColor=Color.FromArgb(243,246,250);
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,RowCount=6,ColumnCount=1,Padding=new Padding(20)};Controls.Add(root);
        root.RowStyles.Add(new RowStyle(SizeType.Absolute,55));root.RowStyles.Add(new RowStyle(SizeType.Absolute,42));root.RowStyles.Add(new RowStyle(SizeType.Percent,40));root.RowStyles.Add(new RowStyle(SizeType.Absolute,38));root.RowStyles.Add(new RowStyle(SizeType.Percent,60));root.RowStyles.Add(new RowStyle(SizeType.Absolute,52));
        root.Controls.Add(new Label{Text=name+" · 워크센터별 발생 횟수 순위\n"+from.ToString("yyyy-MM-dd")+" ~ "+to.ToString("yyyy-MM-dd"),Dock=DockStyle.Fill,Font=new Font(Font.FontFamily,13,FontStyle.Bold)},0,0);
        total.Dock=DockStyle.Fill;root.Controls.Add(total,0,1);
        centers.Columns.Add("rank","순위");centers.Columns.Add("center","워크센터명");centers.Columns.Add("count","발생 횟수");centers.Columns.Add("hours","누적 시간");centers.Columns[0].FillWeight=18;centers.Columns[1].FillWeight=100;root.Controls.Add(centers,0,2);
        recordLabel.Dock=DockStyle.Fill;recordLabel.TextAlign=ContentAlignment.MiddleLeft;root.Controls.Add(recordLabel,0,3);
        foreach(var title in new[]{"기록번호","비가동일자","비가동명","비가동내용","시간","수정 여부"})records.Columns.Add("c"+records.Columns.Count,title);
        records.Columns[3].FillWeight=220;records.Columns[3].DefaultCellStyle.WrapMode=DataGridViewTriState.True;records.RowTemplate.Height=46;root.Controls.Add(records,0,4);
        var footer=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(0,8,0,0)};edit.Text="선택 기록 내용·시간 수정";edit.Width=260;edit.Height=36;edit.BackColor=Color.FromArgb(31,99,200);edit.ForeColor=Color.White;edit.Cursor=Cursors.Hand;footer.Controls.Add(edit);var close=new Button{Text="닫기",Width=100,Height=36};close.Click+=(s,e)=>Close();footer.Controls.Add(close);root.Controls.Add(footer,0,5);
        centers.SelectionChanged+=(s,e)=>{if(!refreshing)LoadRecords();};edit.Click+=(s,e)=>EditRecord();records.CellDoubleClick+=(s,e)=>{if(e.RowIndex>=0)EditRecord();};Reload(null);
    }
    string SelectedCenter(){return centers.CurrentRow==null?null:Convert.ToString(centers.CurrentRow.Tag);}
    void Reload(string preferred){
        rows=CauseCenters.Build(read(),key);total.Text=string.Format("해당 원인 합계 {0:N0}회 · {1} · {2:N0}개 워크센터 | 횟수순 · 동률은 시간·이름순",rows.Sum(r=>r.Count),Analysis.FormatHours(rows.Sum(r=>r.Hours)),rows.Count);
        refreshing=true;try{centers.Rows.Clear();foreach(var row in rows){int n=centers.Rows.Add(centers.Rows.Count+1,row.Name,row.Count.ToString("N0")+"회",Analysis.FormatHours(row.Hours));centers.Rows[n].Tag=row.Name;}if(preferred!=null)foreach(DataGridViewRow row in centers.Rows)if(Convert.ToString(row.Tag)==preferred){centers.CurrentCell=row.Cells[0];break;}}finally{refreshing=false;}LoadRecords();
    }
    void LoadRecords(){
        var name=SelectedCenter();records.Rows.Clear();var center=rows.FirstOrDefault(r=>r.Name==name);edit.Enabled=center!=null;
        if(center==null){recordLabel.Text="현재 이 원인에 해당하는 기록이 없습니다. 수정으로 다른 원인으로 이동했을 수 있습니다.";return;}
        recordLabel.Text=name+" · "+causeName+" 기록 "+center.Count+"건 (이 원인의 기록만 표시)";
        foreach(var r in center.Records.OrderBy(r=>r.Source.date,StringComparer.Ordinal).ThenBy(r=>r.Source.recordId,StringComparer.Ordinal)){int n=records.Rows.Add(r.Source.recordId,r.Source.date,r.Source.reason,string.IsNullOrWhiteSpace(r.Source.remark)?"내용 미입력":r.Source.remark,r.Hours.ToString(CultureInfo.InvariantCulture),edited(r.Source.recordId)?"프로그램 수정":"ERP 원본");records.Rows[n].Tag=r.Source.recordId;}
    }
    void EditRecord(){
        string center=SelectedCenter();if(center==null||records.CurrentRow==null)return;string id=Convert.ToString(records.CurrentRow.Tag);
        using(var form=new LocalCauseDetailsForm(()=>CauseCenters.Filter(read(),center,key,causeName),original,edited,(record,remark,hours)=>{apply(record,remark,hours);Reload(center);},begin,end,id))form.ShowDialog(this);
        Reload(center);
    }
    static DataGridView Table(){var grid=new DataGridView{Dock=DockStyle.Fill,ReadOnly=true,AllowUserToAddRows=false,AllowUserToDeleteRows=false,RowHeadersVisible=false,MultiSelect=false,SelectionMode=DataGridViewSelectionMode.FullRowSelect,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill,BackgroundColor=Color.White,RowTemplate={Height=38}};grid.ColumnAdded+=(s,e)=>e.Column.SortMode=DataGridViewColumnSortMode.NotSortable;return grid;}
}

static class CauseCenterTests {
    internal static void Run(Action<bool,string> check){
        Func<string,string,string,string,DowntimeRow> row=(id,center,remark,h)=>new DowntimeRow{recordId=id,bizUnit="2",workCenter=center,remark=remark,duration=h,date="2026-12-15",reason="고장"};
        var source=new List<DowntimeRow>{row("1","A","레이저 이상","5"),row("2","B","레이저 알람","1"),row("3","B","레이저 출력 저하","1"),row("4","A","레이저 실린더 이상","8"),row("5","C","원인 조사","2"),row("6","C","","3")};
        var details=CauseAnalysis.Build(source);string key=CauseAnalysis.Classify("레이저").Key;
        var ranks=CauseCenters.Build(details,key);
        check(ranks.Count==2&&ranks[0].Name=="B"&&ranks[0].Count==2&&ranks[1].Hours==5,"원인별 워크센터 순위는 횟수 우선·시간 별도");
        var all=CauseAnalysis.Overall(details).Single(c=>c.Key==key);check(ranks.Sum(r=>r.Count)==all.Count&&ranks.Sum(r=>r.Hours)==all.Hours,"워크센터 분포 합계와 전체 원인 합계 일치");
        check(ranks.SelectMany(r=>r.Records).All(r=>r.Source.recordId!="4"),"단일 원인 분포에서 복합 문제 제외");
        var filtered=CauseCenters.Filter(details,"A",key,"레이저 문제");check(filtered.Records.Count==1&&filtered.Records[0].Source.recordId=="1","선택한 라인·원인의 기록만 상세 표시");
        check(CauseCenters.Build(details,"other:").Single().Name=="C"&&CauseCenters.Build(details,"missing:").Single().Count==1,"기타 문제·내용 미입력 분포 확인 가능");
        var session=new LocalEditSession();session.Set(source[2],"실린더 누유",0.5m);var updated=CauseAnalysis.Build(session.Apply(source));
        check(CauseCenters.Build(updated,key).Sum(r=>r.Count)==2&&CauseCenters.Build(updated,CauseAnalysis.Classify("실린더").Key).Single().Name=="B","임시 수정으로 원인이 이동하면 분포와 순위 재집계");
        session.Set(source[0],"실린더 문제",1);updated=CauseAnalysis.Build(session.Apply(source));check(CauseCenters.Filter(updated,"A",key,"레이저 문제").Records.Count==0,"수정 후 선택 그룹이 비어도 빈 상세로 안전 처리");
        check(source[0].remark=="레이저 이상"&&source[0].duration=="5","분포 편집은 취득 원본을 변경하지 않음");
    }
}
