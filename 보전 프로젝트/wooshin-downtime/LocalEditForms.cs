using System;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Windows.Forms;

sealed class LocalCauseDetailsForm:Form {
    readonly Func<CenterDetails> readCenter;readonly Func<string,DowntimeRow> readOriginal;readonly Func<string,bool> isEdited;
    readonly Action<string,string,decimal?> apply;
    readonly DataGridView causes=MakeTable(),records=MakeTable();readonly TextBox original=new TextBox(),remark=new TextBox(),hours=new TextBox();
    readonly Label heading=new Label(),totals=new Label();readonly Button save=new Button(),discard=new Button(),reset=new Button();
    bool refreshing;string selectedId;string draftRemark,draftHours;readonly DateTime from,to;
    internal LocalCauseDetailsForm(Func<CenterDetails> center,Func<string,DowntimeRow> originalReader,Func<string,bool> modified,Action<string,string,decimal?> commit,DateTime begin,DateTime end,string initialRecord=null){
        readCenter=center;readOriginal=originalReader;isEdited=modified;apply=commit;from=begin;to=end;
        Text="비가동 확인 · 프로그램 내 수정";Size=new Size(1180,880);MinimumSize=new Size(1040,760);StartPosition=FormStartPosition.CenterParent;Font=new Font("맑은 고딕",10);BackColor=Color.FromArgb(243,246,250);
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=8,Padding=new Padding(18)};Controls.Add(root);
        foreach(int n in new[]{54,38})root.RowStyles.Add(new RowStyle(SizeType.Absolute,n));root.RowStyles.Add(new RowStyle(SizeType.Percent,36));root.RowStyles.Add(new RowStyle(SizeType.Absolute,32));root.RowStyles.Add(new RowStyle(SizeType.Percent,64));root.RowStyles.Add(new RowStyle(SizeType.Absolute,26));root.RowStyles.Add(new RowStyle(SizeType.Absolute,150));root.RowStyles.Add(new RowStyle(SizeType.Absolute,44));
        heading.Dock=DockStyle.Fill;heading.Font=new Font(Font,FontStyle.Bold);heading.AutoEllipsis=true;root.Controls.Add(heading,0,0);
        root.Controls.Add(new Label{Text="프로그램 내 수정 — ERP 미반영 · 종료 시 삭제 · 기타 문제·내용 미입력은 순위·대표 제외(합계 포함)",Dock=DockStyle.Fill,BackColor=Color.FromArgb(255,244,214),TextAlign=ContentAlignment.MiddleLeft,ForeColor=Color.FromArgb(111,64,0)},0,1);
        causes.Columns.Add("rank","순위");causes.Columns.Add("cause","원인별 요약 · 횟수순");causes.Columns.Add("count","횟수");causes.Columns.Add("hours","누적 시간");causes.Columns[0].FillWeight=15;causes.Columns[1].FillWeight=90;root.Controls.Add(causes,0,2);
        totals.Dock=DockStyle.Fill;totals.TextAlign=ContentAlignment.MiddleLeft;root.Controls.Add(totals,0,3);
        string[] names={"비가동일자","비가동명","비가동내용 (분석용)","시간","분류된 원인","수정 여부"};for(int i=0;i<names.Length;i++)records.Columns.Add("c"+i,names[i]);float[] weights={20,24,62,15,40,23};for(int i=0;i<names.Length;i++)records.Columns[i].FillWeight=weights[i];records.RowTemplate.Height=46;records.Columns[2].DefaultCellStyle.WrapMode=records.Columns[4].DefaultCellStyle.WrapMode=DataGridViewTriState.True;root.Controls.Add(records,0,4);
        root.Controls.Add(new Label{Text="기록을 선택하여 아래에서 수정한 뒤 ‘수정 적용’을 누르세요. 시간은 소수 시간입니다 (1.5 = 1시간 30분).",Dock=DockStyle.Fill},0,5);
        var editor=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,RowCount=2};editor.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,46));editor.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,54));editor.RowStyles.Add(new RowStyle(SizeType.Absolute,25));editor.RowStyles.Add(new RowStyle(SizeType.Percent,100));
        editor.Controls.Add(new Label{Text="ERP 원본 (최신 조회값 · 읽기 전용)",Dock=DockStyle.Fill},0,0);editor.Controls.Add(new Label{Text="비가동내용 · 프로그램에서 사용할 값",Dock=DockStyle.Fill},1,0);
        original.Multiline=true;original.ReadOnly=true;original.ScrollBars=ScrollBars.Vertical;original.Dock=DockStyle.Fill;original.BackColor=Color.FromArgb(235,238,242);original.AccessibleName="선택 기록 ERP 원본";editor.Controls.Add(original,0,1);
        remark.Multiline=true;remark.ScrollBars=ScrollBars.Vertical;remark.Dock=DockStyle.Fill;remark.AccessibleName="수정할 비가동내용";editor.Controls.Add(remark,1,1);root.Controls.Add(editor,0,6);
        var footer=new FlowLayoutPanel{Dock=DockStyle.Fill,WrapContents=false,Padding=new Padding(0,5,0,0)};footer.Controls.Add(new Label{Text="비가동시간 (시간)",Width=140,Height=30,TextAlign=ContentAlignment.MiddleLeft});hours.Width=95;hours.AccessibleName="수정할 비가동시간 (소수 시간)";footer.Controls.Add(hours);
        save.Text="수정 적용";save.Width=110;save.Height=32;save.BackColor=Color.FromArgb(31,99,200);save.ForeColor=Color.White;discard.Text="취소";discard.Width=75;discard.Height=32;reset.Text="ERP 원본으로 되돌리기";reset.Width=190;reset.Height=32;var close=new Button{Text="닫기",Width=85,Height=32};foreach(var button in new[]{save,discard,reset,close})footer.Controls.Add(button);root.Controls.Add(footer,0,7);
        save.Click+=(s,e)=>Commit(false);reset.Click+=(s,e)=>Commit(true);discard.Click+=(s,e)=>LoadDraft();close.Click+=(s,e)=>Close();
        records.SelectionChanged+=(s,e)=>{if(refreshing||records.CurrentRow==null)return;string next=Convert.ToString(records.CurrentRow.Tag);if(next==selectedId)return;if(Dirty()&&!DiscardDraft()){SelectRecord(selectedId);return;}selectedId=next;LoadDraft();};
        FormClosing+=(s,e)=>{if(Dirty()&&!DiscardDraft())e.Cancel=true;};Reload(initialRecord);
    }
    internal void VerifyFilteredEdit(Action<bool,string> check){remark.Text="센서 미감지";hours.Text="0.5";Commit(false);check(records.Rows.Count==0&&selectedId==null&&!save.Enabled,"분류 이동 후 빈 상세 창에서 선택·편집 상태 안전 초기화");}
    bool Dirty(){return selectedId!=null&&(remark.Text!=draftRemark||hours.Text!=draftHours);}
    bool DiscardDraft(){return MessageBox.Show(this,"적용하지 않은 수정값을 버릴까요? ERP 원본에는 영향이 없습니다.","수정 취소",MessageBoxButtons.YesNo,MessageBoxIcon.Question)==DialogResult.Yes;}
    void SelectRecord(string id){refreshing=true;try{foreach(DataGridViewRow row in records.Rows)if(Convert.ToString(row.Tag)==id){records.CurrentCell=row.Cells[0];break;}}finally{refreshing=false;}}
    void Reload(string id){var center=readCenter();heading.Text=center.Name+"\n"+from.ToString("yyyy-MM-dd")+" ~ "+to.ToString("yyyy-MM-dd")+" · 대표 원인(시간 기준): "+center.Representative;totals.Text=string.Format("전체 대상 기록 {0:N0}건 · {1} · 수정 {2:N0}건",center.Records.Count,Analysis.FormatHours(center.Records.Sum(r=>r.Hours)),center.Records.Count(r=>isEdited(r.Source.recordId)));
        refreshing=true;try{causes.Rows.Clear();int rank=0;foreach(var c in center.Causes){int n=causes.Rows.Add(CauseAnalysis.RankLabel(c,ref rank),c.Name,c.Count.ToString("N0")+"회",Analysis.FormatHours(c.Hours));if(c.Excluded)causes.Rows[n].DefaultCellStyle.ForeColor=Color.DimGray;}records.Rows.Clear();foreach(var r in center.Records.OrderBy(r=>r.Source.date,StringComparer.Ordinal).ThenBy(r=>r.Source.recordId,StringComparer.Ordinal)){int n=records.Rows.Add(r.Source.date,r.Source.reason,r.Source.remark,r.Hours.ToString(CultureInfo.InvariantCulture),r.Cause.Name,isEdited(r.Source.recordId)?"프로그램 수정":"ERP 원본");records.Rows[n].Tag=r.Source.recordId;}}finally{refreshing=false;}
        selectedId=id!=null&&records.Rows.Cast<DataGridViewRow>().Any(r=>Convert.ToString(r.Tag)==id)?id:(records.Rows.Count>0?Convert.ToString(records.Rows[0].Tag):null);SelectRecord(selectedId);LoadDraft();
    }
    void LoadDraft(){bool has=selectedId!=null;remark.Enabled=hours.Enabled=save.Enabled=discard.Enabled=reset.Enabled=has;if(!has){original.Clear();remark.Clear();hours.Clear();return;}var row=readCenter().Records.First(r=>r.Source.recordId==selectedId).Source;var erp=readOriginal(selectedId);original.Text="기록번호: "+erp.recordId+Environment.NewLine+"비가동시간: "+erp.duration+" 시간"+Environment.NewLine+"비가동내용:"+Environment.NewLine+(erp.remark??"");remark.Text=row.remark??"";hours.Text=Analysis.ParseHours(row.duration).ToString(CultureInfo.InvariantCulture);draftRemark=remark.Text;draftHours=hours.Text;reset.Enabled=isEdited(selectedId);}
    void Commit(bool restore){if(selectedId==null)return;try{decimal? value=restore?(decimal?)null:LocalEditSession.ParseEditedHours(hours.Text);apply(selectedId,remark.Text,value);Reload(selectedId);}catch(Exception ex){MessageBox.Show(this,ex.Message,"수정 확인",MessageBoxButtons.OK,MessageBoxIcon.Warning);}}
    static DataGridView MakeTable(){var t=new DataGridView{Dock=DockStyle.Fill,ReadOnly=true,AllowUserToAddRows=false,AllowUserToDeleteRows=false,RowHeadersVisible=false,MultiSelect=false,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill,SelectionMode=DataGridViewSelectionMode.FullRowSelect,BackgroundColor=Color.White,ColumnHeadersHeight=34};t.ColumnAdded+=(s,e)=>e.Column.SortMode=DataGridViewColumnSortMode.NotSortable;return t;}
}

sealed class OriginalChangedForm:Form {
    OriginalChangeChoice? choice;
    internal static OriginalChangeChoice? Resolve(IWin32Window owner,LocalEditConflict conflict){using(var form=new OriginalChangedForm(conflict)){return form.ShowDialog(owner)==DialogResult.OK?form.choice:null;}}
    OriginalChangedForm(LocalEditConflict c){Text="ERP 원본 변경 확인 · 프로그램 적용값 선택";Size=new Size(1050,610);MinimumSize=new Size(930,520);StartPosition=FormStartPosition.CenterParent;Font=new Font("맑은 고딕",10);
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=3,Padding=new Padding(18)};root.RowStyles.Add(new RowStyle(SizeType.Absolute,88));root.RowStyles.Add(new RowStyle(SizeType.Percent,100));root.RowStyles.Add(new RowStyle(SizeType.Absolute,50));Controls.Add(root);
        root.Controls.Add(new Label{Text=c.LatestOriginal.workCenter+" · "+c.LatestOriginal.date+" · 기록번호 "+c.LatestOriginal.recordId+"\nERP 원본 내용 또는 시간이 바뀌었습니다. 이 프로그램에서 사용할 값을 선택해 주세요.\n어느 쪽을 선택해도 ERP 원본은 변경되지 않습니다.",Dock=DockStyle.Fill},0,0);
        var compare=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=3,RowCount=2};for(int i=0;i<3;i++)compare.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,33.333f));compare.RowStyles.Add(new RowStyle(SizeType.Absolute,30));compare.RowStyles.Add(new RowStyle(SizeType.Percent,100));var rows=new[]{c.PreviousOriginal,c.LatestOriginal,c.Local};var names=new[]{"이전 ERP 원본","최신 ERP 원본","프로그램 수정값"};for(int i=0;i<3;i++){compare.Controls.Add(new Label{Text=names[i],Dock=DockStyle.Fill,Font=new Font(Font,FontStyle.Bold)},i,0);compare.Controls.Add(new TextBox{ReadOnly=true,Multiline=true,ScrollBars=ScrollBars.Vertical,Dock=DockStyle.Fill,Text="시간: "+rows[i].duration+" 시간"+Environment.NewLine+"내용:"+Environment.NewLine+rows[i].remark},i,1);}root.Controls.Add(compare,0,1);
        var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(0,8,0,0)};var keep=new Button{Text="프로그램 수정값 유지",Width=210,Height=34};var latest=new Button{Text="최신 ERP 값 사용",Width=190,Height=34};var cancel=new Button{Text="조회 취소",Width=120,Height=34,DialogResult=DialogResult.Cancel};keep.Click+=(s,e)=>{choice=OriginalChangeChoice.KeepLocal;DialogResult=DialogResult.OK;};latest.Click+=(s,e)=>{choice=OriginalChangeChoice.UseLatestErp;DialogResult=DialogResult.OK;};buttons.Controls.Add(keep);buttons.Controls.Add(latest);buttons.Controls.Add(cancel);root.Controls.Add(buttons,0,2);CancelButton=cancel;
    }
}
